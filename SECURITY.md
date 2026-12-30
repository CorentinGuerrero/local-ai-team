# Sécurité de Local AI Team

Signale les vulnérabilités en privé avec [le formulaire GitHub](https://github.com/CorentinGuerrero/local-ai-team/security/advisories/new). Indique la version ou le commit, la configuration concernée, l’impact observé et les informations nécessaires au diagnostic. Masque les jetons, les données privées et les chemins personnels avant de joindre des journaux.

## Mode local

Par défaut, le service écoute uniquement sur `127.0.0.1`, contrôle strictement l’en-tête `Host` et ne demande aucun mot de passe. Tout programme exécuté sur la machine peut appeler son API.

## Mode serveur

`LOCAL_AI_TEAM_MODE=server` expose le service au réseau, protégé par un mot de passe.

- **Portée du mot de passe.** Il donne l’équivalent d’un accès shell à la machine et aux accès GitHub configurés : une personne connectée peut lancer des agents et des commandes, lire les projets et publier sur GitHub. Le jeton `LOCAL_AI_TEAM_TOKEN` donne le même accès. Choisis des valeurs uniques et longues, et un compte système dédié aux droits limités.
- **HTTPS obligatoire.** Le service parle HTTP. Place-le derrière un reverse proxy HTTPS et interdis l’accès direct à son port (écoute sur `127.0.0.1` ou pare-feu). Sans HTTPS, le mot de passe, le jeton et le cookie circulent en clair.
- **Limite de tentatives.** Elle porte sur l’adresse IP de la connexion, sans croire `X-Forwarded-For`. Derrière un proxy, tous les visiteurs partagent donc la même adresse : un attaquant peut bloquer le propriétaire pendant quinze minutes, jetons MCP compris. Les sessions déjà ouvertes restent valides. Ajoute si besoin un filtrage au niveau du proxy. Un redémarrage remet le compteur à zéro.
- **Secrets en mémoire.** Au démarrage, le mot de passe et le jeton sont retirés de `process.env`, puis seuls leurs hachages sont conservés (`scrypt` pour le mot de passe, SHA-256 pour le jeton aléatoire). Les processus enfants n’en héritent pas. Cela n’isole pas un agent exécuté sous le même compte : le système peut encore exposer l’environnement initial du service (`/proc/<pid>/environ` sous Linux), et un fichier de configuration lisible reste lisible.
- **Sessions.** Cookie `HttpOnly` et `SameSite=Strict`, avec `Secure` quand la requête arrive en HTTPS. Les sessions vivent en mémoire pendant sept jours au plus.
- **Contrôle `Host`.** Il est levé en mode serveur. Toutes les routes `/api/*` exigent une session ou le jeton, hormis la connexion, la déconnexion et l’état de session. Les fichiers de l’interface sont publics.
- **Un seul utilisateur.** Il n’y a ni comptes distincts, ni rôles, ni second facteur.

## Contrôles avant publication

- **Secrets.** Les lignes ajoutées par une mission sont fouillées avant toute publication. Seuls le fichier, la ligne, le type et une empreinte SHA-256 de la valeur sont conservés, pas la valeur elle-même. La recherche reconnaît des formats courants : elle réduit le risque, elle ne le supprime pas.
- **Dépendances.** Le nom et la version des paquets ajoutés ou modifiés sont envoyés à npm ou PyPI, et à OSV.dev, sans aucune autre donnée du projet. Ce contrôle se coupe par dépôt dans **Tests et CI**. Une mission confidentielle strictement locale n’envoie rien.
- **Portée.** Ces contrôles protègent d’une erreur d’agent. Ils ne détectent ni les failles du code, ni un paquet malveillant encore inconnu.

Le détail est dans [Développement et autonomie](docs/workflow.md#recherche-de-secrets).

## Code mode

En code mode ([packages/agents/sandbox.ts](packages/agents/sandbox.ts)), un agent fait exécuter au service un script qu’il a écrit. Le script est traité comme du code hostile.

- **Isolation.** Par défaut, le script s’exécute dans QuickJS compilé en WebAssembly, dans un worker thread du service. Il n’a accès qu’au langage et aux fonctions de l’API qu’on lui passe : ni Node, ni `fetch`, ni fichiers, ni processus, ni modules, ni minuteries. La frontière est celle de WebAssembly ; QuickJS est moins audité que V8, et une faille du moteur permettrait au plus d’agir dans le worker. Avec `LOCAL_AI_TEAM_SANDBOX=container`, le script tourne plutôt dans Node, en conteneur : `--network=none`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges`, utilisateur 65534, mémoire, CPU et processus limités, et Node sous `--permission`, sans fichiers, processus enfants, workers ni addons. Le module `vm` n’est pas utilisé comme barrière.
- **Réseau.** Il est coupé dans les deux modes : QuickJS n’a aucune fonction réseau, et le conteneur n’a pas de réseau. L’ancien mode « processus », dont le réseau restait ouvert, n’existe plus.
- **Données.** Le script ne voit que l’API de capacités de son contexte (projet et module, ou assistant), avec les restrictions de dépôts de l’agent. Il ne reçoit ni variable d’environnement du service ni jeton : les appels à GitHub ou aux autres services sont faits par le service.
- **Écritures.** Les fonctions exposées ne font que lire ou créer des propositions dans la boîte de réception. Aucune n’envoie, ne publie ou ne supprime.
- **Limites.** 30 secondes (une boucle sans fin est interrompue par QuickJS, et le worker est arrêté à l’échéance), 256 Mo, 200 appels, 400 000 caractères de sortie et 200 lignes de journal par script. Les dépassements arrêtent le script.

## Assistant : comptes Google et mails

- **Jetons.** Le jeton de rafraîchissement Google et le secret du client OAuth sont chiffrés (AES-256-GCM) dans `assistant.sqlite`. La clé est dans `assistant.key` (droits 600), à côté de la base, ou dans `LOCAL_AI_TEAM_SECRET_KEY` (32 octets en base64) pour la garder hors du volume de données. Les jetons d’accès restent en mémoire. Aucun jeton n’apparaît dans l’état envoyé à l’interface, dans les journaux ou dans l’environnement des agents : les appels à Google sont faits par le service. La déconnexion révoque le jeton chez Google.
- **Retour OAuth.** Le flux utilise PKCE (S256). Le retour `/oauth/google/callback` n’accepte qu’un `state` créé par « Connecter Google », à usage unique et valable 10 minutes. En mode serveur, l’URI de redirection est construite à partir de `LOCAL_AI_TEAM_PUBLIC_URL`.
- **Autorisations.** `gmail.readonly`, `gmail.compose`, `calendar.readonly` et `calendar.events` (création d’un événement : après acceptation dans la boîte de réception y compris en discussion ; les comptes déjà connectés doivent être reconnectés pour l’accorder). Aucune fonction du service n’appelle l’envoi, la suppression ou la modification de mails. L’API exposée aux agents n’a pas de fonction d’envoi, ce que vérifie `test/assistant.test.mjs`. Les étiquettes du tri sont locales.
- **Données de mail.** Seuls les en-têtes (expéditeur, destinataires, objet, date, extrait) sont conservés dans `assistant.sqlite` pour le graphe et la page Mails. Les corps sont lus chez Google à la demande. Ils sont transmis au moteur de l’agent, qui peut être un service tiers. Les mails confidentiels sont exclus avant tout traitement.
