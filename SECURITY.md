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
