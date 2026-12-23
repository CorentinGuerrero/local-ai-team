# Local AI Team

Local AI Team coordonne des agents configurables pour analyser tes dépôts Git, préparer des modifications, lancer les tests et relire le diff. Sur un dépôt GitHub, l’outil peut aussi publier les issues et les pull requests (PR).

[Contribuer](CONTRIBUTING.md) · [Signaler une vulnérabilité](SECURITY.md) · [Licence MIT](LICENSE)

[Mise à jour, retour arrière et fonctionnement du worker](docs/MIGRATION.md)

## Vue d’ensemble

Local AI Team est un service Node.js qui tourne sur ta machine. Son interface web, servie sur `127.0.0.1:4317`, envoie ses demandes à l’API NestJS sur Fastify. Le serveur confie les analyses et missions aux agents (Claude Code, Codex, GitHub Copilot ou Ollama), applique leurs propositions dans des copies Git isolées, lance les tests dans un conteneur sans réseau, puis fait relire le résultat avant toute publication sur GitHub.

### Modules de projet et assistant personnel

Chaque projet peut combiner **Dev**, **Communication** et **Assistant** dans ses réglages. Le démarrage guidé crée un projet et des agents modifiables. Tu peux le relancer depuis Agents. Au premier démarrage après la mise à jour, les projets existants reçoivent le module Dev avec leurs dépôts, agents et missions. La désactivation de Dev suspend les missions de code en attente et permet de les reprendre en réactivant le module.

| Contexte | Usage |
| --- | --- |
| Dev | Dépôts, missions de code, objectifs, workflow GitHub, et discussions avec le contexte d’un dépôt |
| Communication | Brouillons de posts LinkedIn, notes de version et billets, à partir des livraisons du projet et de tes idées, dans ta voix. |
| Assistant | Mails et agenda du projet. Chaque projet a ses propres comptes et règles de confidentialité. |
| Mon assistant | Espace personnel unique, accessible au-dessus des projets : tri des mails, brouillons de réponse, résumé du jour et relances, à partir de ton compte Google. |

Les discussions avec un agent sont disponibles partout. Les accès sont réglables dans Agents. Les mails et l’agenda nécessitent le profil Assistant, un compte connecté et le code mode. **Supprimer la discussion**, en bas d’une discussion, efface tous ses messages une fois que l’agent a répondu ; un objectif préparé depuis la discussion est conservé avec sa copie de l’échange. Dev et Communication partagent les agents et la mémoire du projet. Les projets et l’assistant utilisent les mêmes mécanismes de planification, de quotas, de notification et de validation. La boîte de réception peut afficher le contexte actif, les propositions Dev, Communication ou Assistant, ou l’ensemble.

### Publications et documents

Dans **Communication → Noter une idée** ou **Créer une campagne**, ouvre **Sources** pour joindre un dépôt du projet et jusqu’à trois sites HTTPS publics. L’agent lit jusqu’à cinq pages par site (même nom d’hôte), liens fournis inclus. Il suit les liens directs vers les rubriques produit, présentation, documentation et tarifs, avec un budget de 6 000 caractères par site. L’agent doit avoir accès au dépôt via le module Dev et la permission GitHub. Il reçoit des extraits de documentation du dernier commit local, une liste de fichiers et les derniers titres de commits. Les pages sont lues sans cookies, redirection ni JavaScript (IPv4, 1 Mo par page). Utilise des liens directs sans jeton. Les URL restent associées au brouillon et les extraits partent au modèle sélectionné. Un lien fourni inaccessible interrompt la rédaction. Les pages découvertes inaccessibles sont ignorées.

Dans **Communication → Charte**, ou dans les réglages du projet, choisis l’identité des visuels et des textes, avec un aperçu immédiat :

- **Automatique** (par défaut) : le service lit le site indiqué, sinon un site cité dans tes sources, ton message ou la description du projet. Sans site exploitable, l’agent choisit une palette adaptée au projet. Le résultat est enregistré au premier visuel et reste le même ensuite.
- **Personnalisée** : fond, accent, police et logo (PNG ou JPEG). **Détecter la charte du site** préremplit ces champs.

Les couleurs et la police sont estimées depuis le HTML et jusqu’à trois feuilles CSS de même origine. Le logo détecté doit être un PNG ou un JPEG du même site, 300 Ko maximum. Un logo SVG n’est pas repris.

Dans une **discussion** avec un agent de Communication, ou avec le Product Manager d’un projet Dev, demande des slides ou une présentation : elles s’affichent sous sa réponse, en 16:9 ou en 4:5, avec les exports PDF et PowerPoint. Poursuis la discussion pour les corriger. Si Docs et Slides sont connectés, **Créer dans Google Slides** prépare la demande à valider.

Crée une campagne à partir d’une idée ou d’un brouillon. Dans **À décider**, vérifie les pièces, écarte celles à retirer et retiens le reste. L’image PNG reprend l’accroche du post.

**Concevoir le carrousel** demande à l’agent un plan de 5 à 8 slides à partir du texte : couverture, idée, chiffre, étapes, liste, avant/après, citation et appel à l’action. Le service les met en page avec les couleurs, la police et le logo de la charte. Un chiffre, une citation ou un lien absent du texte n’est pas mis en avant, mais relis les titres et les phrases. Écris une consigne puis clique sur **Refaire les slides** pour corriger le plan. Le PDF (1080 × 1350) contient des images : son texte n’est pas sélectionnable. L’export **PowerPoint (.pptx)** garde des textes, des formes et le logo modifiables, et s’ouvre aussi dans Keynote ou Google Slides. Il utilise Arial, Georgia ou Courier New, présentes sur la plupart des postes, à la place de Manrope et de la police à chasse fixe.

Choisis **Carrousel illustré par l’agent** dans une campagne ou coche **Illustrations sur mesure** sur une publication. En discussion, demande par exemple « Crée un carrousel illustré sur la construction d’une maison en terre crue ». L’agent dessine les formes de chaque page en tenant compte de la charte du projet. Les tracés restent visibles dans le PDF et modifiables dans le PowerPoint. L’export direct Google Slides utilise la mise en page classique sans ces tracés.

L’illustration peut nécessiter un appel supplémentaire et une tentative de correction ciblée. Une page sans dessin valide conserve son contenu. Le lecteur SVG accepte uniquement des formes géométriques simples et des chemins absolus M, L, H, V, Q, C et Z dans un cadre de 100 × 100. Il limite chaque dessin à 24 formes et 3 000 caractères. Les scripts, feuilles de style et ressources externes sont exclus.

Pour exporter vers Google, active les API Docs et Slides, configure le client OAuth dans Comptes puis connecte Docs et Slides. Cette connexion distincte demande uniquement `drive.file`. Coche Google Docs et Slides dans les accès de l’agent. Ouvre un élément retenu dans **À décider**, propose un Doc ou des Slides et valide la nouvelle demande. Ouvre ensuite la demande traitée pour retrouver le lien. Les Slides sont conçues avant la validation, en 16:9, et affichées dans la demande. Dans Google, les textes et les formes restent modifiables, avec les couleurs et la police de la charte. Le logo n’est pas repris : ajoute-le dans Google Slides. Aucun fichier existant du Drive n’est parcouru. Retirer l’accès local efface le jeton enregistré. Tu peux également révoquer l’autorisation dans ton compte Google.

### API de capacités

Le service prépare une API interne par projet ou assistant et par agent via `capabilitiesFor(projectId, agentId, module?)`. Le module explicite doit être actif sur le projet. Par défaut, le service choisit Dev lorsqu’il est actif, Communication pour les projets Communication seuls, et le contexte personnel pour l’assistant. Le contrat est défini dans [packages/capabilities/capabilities.d.ts](packages/capabilities/capabilities.d.ts) et vérifié par `npm run typecheck`.

| Module de l’API | Disponible dans | Opérations |
| --- | --- | --- |
| `memory` | Projets et assistant | `read()` renvoie les notes et les leçons retenues accessibles à l’agent. |
| `inbox` | Projets et assistant | `list()` lit les éléments accessibles. `propose({ title, text })` dépose une proposition en attente. |
| `journal` | Projets et assistant | `list()` lit les entrées récentes accessibles. |
| `github` | Dev | `readIssue(repoId, number)` lit une issue. `proposeIssue({ repoId, title, text })` prépare un brouillon dans la boîte de réception. |
| `mail` | Assistant, compte connecté | `search`, `read`, `thread`, `label` (étiquette locale), `draft` et `draftReply` (brouillons Gmail), `followUps()`. Aucune fonction d’envoi. |
| `calendar` | Assistant, compte connecté | `events`, `availability`. `proposeEvent` dépose une proposition dans la boîte de réception : l’événement n’est créé dans Google Agenda (avec invitation des participants) qu’une fois la proposition acceptée, le lien de création pré-rempli restant disponible en repli. |
| `posts` | Communication | `list`, `examples` (textes validés), `check` (tics d’écriture), `formats`. `proposeDraft({ format, idea })` lance un brouillon à relire. Aucune fonction de publication. |
| `graph` | Assistant, compte connecté | `contact(email)`, `neighbors(entité, { limit, since })`. `proposeLink` dépose un lien à valider. |

Les lectures de GitHub respectent les restrictions de dépôts de l’agent. Toute demande d’écriture externe transmise à cette API crée une proposition. La validation humaine se fait dans la boîte de réception et déclenche la publication du brouillon GitHub.

### Mon assistant : mails et agenda

L’assistant trie tes mails, prépare des brouillons de réponse, résume ta journée et te rappelle les relances. **Il n’envoie rien** : les brouillons arrivent dans Gmail, où tu les relis et les envoies. Gmail est le seul fournisseur de la v1. Le module `mail` reste indépendant de Gmail, pour accueillir IMAP plus tard.

**Connecter Google.** Local AI Team étant auto-hébergé, tu utilises ton propre client OAuth :

1. Dans [Google Cloud Console](https://console.cloud.google.com/), crée un projet, puis active **Gmail API** et **Google Calendar API**.
2. Configure l’**écran de consentement OAuth** (type Externe). Ajoute ton adresse comme utilisateur de test.
3. Crée un **ID client OAuth** de type *Application Web*. Déclare comme URI de redirection `http://127.0.0.1:4317/oauth/google/callback` en local, ou `LOCAL_AI_TEAM_PUBLIC_URL` suivi de `/oauth/google/callback` en mode serveur.
4. Dans **Mon assistant › Comptes**, renseigne le Client ID et le secret (ou `LOCAL_AI_TEAM_GOOGLE_CLIENT_ID` et `LOCAL_AI_TEAM_GOOGLE_CLIENT_SECRET`), puis clique sur **Connecter Google**.

Les autorisations demandées sont `gmail.readonly`, `gmail.compose` (brouillons), `calendar.readonly` et `calendar.events` (création d’un événement, uniquement après ton acceptation). Un compte connecté avant l’ajout de `calendar.events` doit être reconnecté pour l’accorder. Gmail fait partie des API « restreintes » de Google : une application non vérifiée affiche un avertissement au consentement et reste limitée à 100 utilisateurs, ce qui suffit pour un usage personnel. En statut « Testing », Google retire l’accès au bout de 7 jours : publie l’application depuis l’écran de consentement pour garder la connexion. Pendant les 7 jours qui suivent une connexion, **Comptes** rappelle la date de coupure. Si Google refuse le jeton, une notification te demande de reconnecter le compte au lieu de laisser les routines échouer en silence. Ces règles dépendent de Google : vérifie-les dans sa documentation.

**Vérifier la configuration**, dans **Comptes**, contrôle chaque étape dans l’ordre : client OAuth, compte connecté, jeton, puis un appel réel à Gmail et à Google Agenda. Une API restée désactivée dans Google Cloud est nommée, avec l’endroit où l’activer. L’URI de redirection se copie d’un clic.

**Routines.** Une fois le compte connecté, **Préparer mon assistant** ajoute une assistante en code mode et trois planifications : **Tri des mails** toutes les heures (à traiter, à lire, sans action, avec un brouillon pour chaque mail à traiter), **Résumé du jour** à 8 h (agenda, mails importants, relances) et **Relances** à 9 h. Chaque passage dépose une synthèse dans la boîte de réception. Dans **Mails**, marque un mail « Attendre une réponse » : sans réponse après le délai, une relance est préparée. Tu peux aussi y lier une conversation à un projet ou la rendre confidentielle.

**Graphe des contacts.** L’assistant tient un graphe léger dans `assistant.sqlite` : personnes, organisations (domaine des adresses professionnelles), conversations, événements et projets. Il est rempli à partir des seules données structurées : en-têtes des mails, participants de l’agenda et tes marquages. Aucun LLM n’en extrait d’entités. Avant de répondre, un script peut appeler `graph.contact(expéditeur)` pour joindre les derniers échanges et le projet lié, sans charger toute la boîte. Un lien proposé par un agent n’existe qu’après validation.

**Confidentialité.** Le contenu des mails n’est jamais stocké par Local AI Team : il est lu chez Google quand un agent en a besoin. Il part ensuite vers le moteur de l’agent : Claude, Codex ou Copilot l’envoient à leur fournisseur, alors qu’un agent Ollama garde tout sur ta machine. Les adresses et domaines déclarés dans **Comptes › Confidentialité**, et les conversations marquées confidentielles, sont exclus du traitement.

### Communication : posts et notes de version

Le module Communication prépare des brouillons. **Il ne publie rien sur LinkedIn** : tu relis, tu ajustes, tu copies et tu publies toi-même.

- **Livraisons.** Dans un projet qui a Dev et Communication, ouvre une mission de code et clique sur **À annoncer**. Une fois sa PR fusionnée, un post et une note de version sont rédigés et déposés dans la boîte de réception.
- **Idées.** **Noter une idée** dans la page Communication produit un brouillon : post LinkedIn avec trois accroches, newsletter ou billet, ou note de version.
- **Voix.** Un brouillon gardé, corrigé ou non, rejoint les exemples de voix du projet. Les quatre derniers servent aux brouillons suivants, les textes corrigés en priorité. Les consignes de l’agent rédacteur (rôle « Rédactrice », « Communication »…, sinon le premier agent du projet) complètent le ton.
- **Tics d’écriture.** Chaque brouillon est vérifié : tirets cadratins et formules creuses (« dans un monde où », « game changer »…) sont signalés avant la relecture.
- **Publication.** La page Communication classe les brouillons par statut (à relire, gardés, publiés), avec **Copier** et un lien vers LinkedIn. Une note de version gardée peut devenir une **release GitHub**, créée seulement après validation.

Avec le code mode, l’agent rassemble d’abord la matière utile (journal, mémoire, exemples) par un script, puis rédige à partir de ce résumé.

### Vidéos animées

Dans **Communication → Publications → Créer une vidéo**, donne une idée en une phrase ou laisse le champ vide avec **Idée ou carte blanche**. L’agent choisit un angle et propose les scènes et les animations à partir des informations du projet. Si ton texte est déjà écrit, choisis **Texte déjà rédigé**. Sur un brouillon, utilise **Générer une vidéo animée** pour partir de sa dernière version.

- **Sans modèle** par défaut, le découpage reprend le carrousel à jour ou sélectionne jusqu’à huit passages du texte. Il privilégie le début et la fin. Pour maîtriser le découpage, écris une phrase courte par ligne.
- **Avec un agent** autorisé à préparer les publications, utilise Claude Code, Codex, Copilot ou Ollama. Le modèle peut être remplacé pour cette vidéo uniquement. Le texte, la consigne et le ton sont transmis au moteur choisi. Si la charte automatique manque, l’app peut aussi consulter le site et demander une palette. L’éditeur signale un scénario complété ou remplacé à partir du texte source. Relis les faits et les chiffres.
- **Univers visuel** dans la charte du projet ou directement dans l’éditeur pour une seule vidéo. L’app interprète la consigne de mise en scène, même sans modèle. Essaie « Suivre un colis, sans robots » ou « Un univers minimaliste ». En mode automatique, elle utilise des mots-clés du texte, du nom, de la description, de l’adresse du site et du contexte renseigné. Lors d’un import de charte, elle peut aussi retenir un thème détecté dans le texte de la page. Un agent peut suggérer un thème si le contexte ne suffit pas. L’éditeur indique la sélection avant le montage.
- **Réalisation** propose trois niveaux. **Automatique** conserve les animations prédéfinies. **Créatif** laisse l’agent combiner jusqu’à quatre éléments placés automatiquement. **Avancé** lui confie jusqu’à dix calques par scène, leurs trajectoires, tailles, rotations, entrées et transitions. Le minutage suit la durée de la voix. Essaie « Commence par une pile de fiches, puis une page blanche. Termine sur la pile du début. »
- En **Avancé**, l’agent peut dessiner des illustrations SVG originales et animer leurs pièces sur des calques séparés. Avant l’export, le moteur local vérifie trois instants par scène et peut demander une correction des illustrations rejetées, peu visibles ou coupées. Cette vérification technique ne juge pas la fidélité au récit.
- Les deux modes dirigés ajoutent une demande au modèle choisi. Avec un texte existant, laisse l’agent en sélection automatique pour conserver le texte et ne lui confier que les animations. L’éditeur indique les scènes revenues à une animation classique. Tu peux aussi remplacer chaque composition par une animation prédéfinie. Le moteur accepte uniquement des composants et paramètres validés, sans exécuter de code généré.
- **Animations classiques** choisies parmi neuf univers prédéfinis. Les robots sont réservés à Local AI Team ou à un choix explicite. Pour un sujet inconnu, l’app utilise des formes abstraites. Le choix manuel d’une animation est prioritaire pour sa scène. Les variantes conservent l’univers du premier montage.
- **Montage** sur la machine du service, avec les couleurs et le logo du projet quand ils sont disponibles. Ajuste les titres et les phrases, déplace les scènes et laisse le moteur choisir les animations ou choisis-les toi-même. Écoute les extraits des six voix françaises ou sélectionne **Sans voix**. La musique est indépendante.
- **Export** MP4 portrait 1080 × 1350 à 30 images/s avec sous-titres intégrés et fichier SRT séparé. Le minutage suit chaque scène, puis estime les intervalles des phrases longues. Limites de 9 scènes, 150 secondes et un seul rendu simultané. L’interface permet de suivre le rendu, l’annuler, le reprendre ou créer une variante. Aucune publication automatique.

Avec l’image Docker (mode serveur), rien n’est à installer à la main : l’image contient FFmpeg (libx264), `curl` et `uv`, et le démarrage du conteneur lance `scripts/start.sh`, qui supervise l’installateur (`node scripts/setup-video.mjs --auto`) avec un délai maximal indépendant (`LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT` plus 30 s) : à l’expiration ou en cas d’échec, le conteneur sort avec un code non nul sans lancer le serveur. Python 3.12, les dépendances et les modèles sont téléchargés une fois dans `/data/video-engine`, puis réutilisés après chaque déploiement tant que `/data` est un volume persistant. Le conteneur a besoin d’un accès réseau au premier démarrage ; le service n’écoute qu’une fois l’installation terminée, donc un déploiement n’est déclaré sain qu’avec un moteur prêt. L’installation est limitée à 25 minutes (`LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT`, en secondes) : au-delà, le conteneur s’arrête avec un code non nul. Si l’installation échoue (réseau, téléchargement), le conteneur s’arrête avec une erreur visible dans les journaux et se relance selon ta politique de redémarrage.

Pour activer le montage sur macOS ou Linux hors Docker, installe `uv`, `curl` et FFmpeg avec libx264 sur la machine du service. Depuis la racine du dépôt, lance une fois `npm run video:setup`. Cette étape télécharge Python 3.12 et ses dépendances, Manrope, le modèle français Pocket TTS de Kyutai sans clonage et les voix. Recharge la page après installation. Ollama est facultatif.

Le moteur est dans `video-engine/` sous le répertoire de données, configurable séparément par `LOCAL_AI_TEAM_VIDEO_ENGINE`. Les fichiers restent dans `videos/` sous le répertoire de données. Supprimer la vidéo ou son projet efface les exports associés.

### Code mode

Dans l’assistant et le module Communication, un agent peut activer **Code mode** dans sa configuration. Au lieu de recevoir toutes les données dans son contexte, il écrit un court script JavaScript qui lit l’API de capacités, filtre et résume, puis renvoie seulement ce qui sert à la tâche. Pour trier 200 éléments, le modèle ne voit que les quelques lignes retenues.

Dans une **discussion**, l’agent en code mode écrit un script à chaque message avant de répondre : pour une question sur un fil de mails, il cherche les mails concernés, puis répond à partir du résultat. Les demandes de création d’événement passent par `calendar.proposeEvent` et attendent une validation dans la boîte de réception. Le module `github` reste réservé à Dev. Le script ne peut ni étiqueter, ni préparer de brouillon, ni créer d’autre proposition. Les mails confidentiels restent exclus, et le script s’affiche sous la réponse. S’il échoue, l’agent le dit au lieu de répondre sans les mails.

Le script s’exécute dans un bac à sable ([packages/agents/sandbox.ts](packages/agents/sandbox.ts)) :

- **QuickJS** par défaut : un moteur JavaScript compilé en WebAssembly, lancé dans un worker thread du service. Le script n’y trouve que le langage et les fonctions de l’API : pas de réseau, de fichiers, de processus, de modules ni de minuteries. Rien à installer en dehors de `npm ci`, en local comme dans l’image Docker du mode serveur.
- **Conteneur** avec `LOCAL_AI_TEAM_SANDBOX=container` : Node dans Docker ou Podman, avec `--network=none`, système de fichiers en lecture seule, utilisateur sans droits, limites de mémoire et de processus. L’image par défaut est `node:22-alpine`, à charger avec `docker pull node:22-alpine`. `LOCAL_AI_TEAM_SANDBOX_IMAGE` en choisit une autre.

Le script ne parle qu’à l’API, par des messages JSON, et ne reçoit aucun secret. Il est arrêté au-delà de 30 secondes, 256 Mo, 200 appels à l’API ou 400 000 caractères de sortie. Son résultat est tronqué à 20 000 caractères. Une erreur repart vers l’agent, qui peut corriger le script deux fois. Les fonctions `propose…` créent des propositions à valider, et aucune fonction n’envoie ni ne publie. Le script, ses appels, sa durée, les caractères lus et transmis et une estimation des tokens évités sont affichés avec le résultat. `LOCAL_AI_TEAM_SANDBOX` accepte `auto` (défaut, QuickJS), `quickjs`, `container` ou `off`. L’ancienne valeur `process` utilise désormais QuickJS. En Dev, les agents gardent leur fonctionnement actuel : Claude Code et Codex lisent et modifient déjà le code eux-mêmes.

### Architecture

```mermaid
flowchart LR
  U["Interface Vue"] -->|"HTTP et SSE"| S["NestJS et Fastify"]
  S <-->|"IPC"| W["Worker"]
  W --> DB[("SQLite et Drizzle")]
  W --> R["Agents et modèles"]
  W --> G["Git, GitHub et tests"]
```

### Fichiers

| Fichier | Rôle |
| --- | --- |
| `apps/api/src/` | Contrôleurs HTTP, contrôle d’accès et démarrage de Fastify. |
| `apps/worker/` | Supervision, file des missions et planification. |
| `apps/worker/src/actions/` | Actions métier exécutées par le worker. |
| `packages/development/automation.ts` et `packages/development/delivery.ts` | Suivi des étapes, contrôles de publication et métriques de livraison. |
| `packages/core/memory.ts` | Sélection du contexte de mission à partir de la mémoire du projet. |
| `packages/development/missions.ts` | Exécution des missions, de la préparation à la publication. |
| `packages/development/development.ts` | Développement (sélection de fichiers, boucle agentique, mode Codex), revue et discussions. |
| `packages/development/evidence.ts` | Sélection et lecture bornée des fichiers pour les analyses et les discussions. |
| `packages/development/review-context.ts` | Lecture seule du dépôt par le relecteur, au commit relu. |
| `packages/development/git.ts` | Révisions de départ, copies Git isolées, chemins autorisés et révisions proposées. |
| `packages/development/containers.ts` | Choix de Docker ou Podman et exécution des tests, en conteneur ou sur la machine. |
| `packages/development/github.ts` | Appels à GitHub CLI : issues, PR, checks, merge et retours de correction. |
| `packages/core/process.ts` | Lancement des commandes externes avec délai et taille de sortie bornés. |
| `packages/core/log.ts` | Événements techniques en JSON, reliés par requête, mission, tentative et étape. |
| `packages/core/project-memory.ts` | Notes, journal et leçons du projet, et contexte de mémoire envoyé aux agents. |
| `packages/agents/analysis-runs.ts` | Exécution des analyses, planifications et discussions, et brouillons d’issues. |
| `packages/development/objectives.ts` | Objectifs, envoi des issues, suivi des PR fusionnées et commandes de vérification. |
| `packages/development/security-updates.ts` | Corrections Dependabot planifiées et conditions de leur publication. |
| `packages/assistant/` | Assistant personnel : connexion Google, mails, agenda et graphe des contacts (`assistant.sqlite`). |
| `packages/communication/` | Brouillons, campagnes, charte, plan des slides, et lecture des sources Git et Web. |
| `packages/capabilities/` | API de capacités exposée aux agents, et son contrat de types. |
| `packages/agents/project-context.ts` | Fiche de contexte du projet, rédigée à partir du site, du dépôt et des explications. |
| `packages/agents/code-mode.ts` et `packages/agents/sandbox.ts` | Code mode : scripts des agents et bac à sable QuickJS ou conteneur. |
| `packages/core/types.d.ts` | Types de l’état partagés par les modules en TypeScript. |
| `packages/core/notify.ts` | Notifications macOS et webhook quand une décision attend la personne. |
| `packages/core/auth.ts` | Mode serveur : configuration, mot de passe, sessions et limite de tentatives. |
| `apps/mcp/main.ts` | Serveur MCP (stdio) qui expose la mémoire du projet aux sessions Claude Code ou Codex. |
| `packages/agents/runner.ts` | Appels aux CLI d’agents et à Ollama, prompts d’analyse, extraction des propositions et des leçons. |
| `packages/database/` | Persistance SQLite, schéma Drizzle, migrations SQL et import de l’ancien `atelier.json`. |
| `apps/web/` | Interface Vue 3 et Vite, y compris le tableau des missions et l’aperçu autonome. |
| `packages/visuals/` | Mise en page des slides, illustrations et exports PowerPoint. |
| `tests/` | Tests unitaires, contrats HTTP, scénarios Playwright et utilitaires partagés. |
| `apps/site/` | Site public déployé par GitHub Pages. |
| `scripts/` | `doctor.mjs` (diagnostic), `exercise.mjs` (dépôt d’exercice), `build-preview.mjs` (aperçu hors ligne), `preview-seed.mjs` (données de l’aperçu) et `preview-adapter.js` (adaptateur de l’aperçu). |
| `dist/Local-AI-Team-apercu.html` | Aperçu hors ligne généré par `npm run preview`, non versionné. La CI le publie en artefact. |
| `.github/workflows/ci.yml` | CI GitHub : `npm run check`, `npm run typecheck`, `npm test` et `npm run preview` (aperçu publié en artefact). |
| `CONTRIBUTING.md` | Guide pour vérifier les changements et reconstruire l’aperçu. |
| `package.json` | Scripts npm et version minimale de Node.js (22.13). |

### Flux de données

1. Création d’un projet : le dépôt est sélectionné localement ou cloné depuis GitHub, puis enregistré dans la base SQLite `.data/local-ai-team.sqlite`.
2. Pour une analyse ou une mission, le serveur assemble le contexte : notes partagées, leçons validées, journal récent et extraits Git (documents, fichiers choisis par l’agent, derniers commits, liste des fichiers).
3. `packages/agents/runner.ts` envoie ce prompt au CLI choisi sur son entrée standard, ou à Ollama en local. Les réponses des CLI sont limitées à 200 Ko, et les analyses sont tronquées à 30 000 caractères.
4. Une mission de code applique les fichiers proposés dans des copies Git isolées, lance les tests dans un conteneur sans réseau sur la révision concernée, puis fait relire le diff et les résultats.
5. La publication passe par GitHub CLI (`gh`) : PR en brouillon, ou PR prête puis squash merge, selon le niveau d’autonomie choisi.

## Démarrer en local

Node.js 22.13 ou ultérieur et Git sont nécessaires. Le dépôt utilise les workspaces npm. QuickJS isole les scripts et Zod valide les données du suivi des missions.

```sh
npm ci
npm run doctor
npm start
```

Ouvre [Local AI Team](http://127.0.0.1:4317) et choisis **Créer un projet**. Sélectionne un dossier Git déjà cloné, clone une URL GitHub dans un dossier parent ou ajoute un dépôt plus tard. Sur macOS, le bouton de sélection ouvre un dialogue. Ailleurs, saisis un chemin absolu. Le clone crée un sous-dossier portant le nom du dépôt et refuse d’écraser un dossier existant.

Dans **Travaux → Suivi en direct**, filtre les missions par état ou cherche un titre, un agent ou une étape. Clique sur une mission pour ouvrir sa fiche. Le tableau Vue reste synchronisé avec le service via `/api/events`.

`npm start` compile le serveur TypeScript, le worker, MCP et l’interface Vue, puis démarre le serveur. Pour lancer directement `node dist/apps/worker/server.js`, exécute d’abord `npm run build`. Docker compile ces deux composants à la construction de l’image.

Pour partir de zéro, choisis **Créer un nouveau dépôt**, à la création du projet ou plus tard dans **Dépôts → Ajouter un dépôt**. Local AI Team crée le dossier, initialise Git sur la branche `main` et enregistre un premier commit avec un README tiré de la description et un `.gitignore`. Le dépôt va dans `~/LocalAITeam`, ou dans `LOCAL_AI_TEAM_PROJECTS_DIR`, sauf si tu choisis un autre dossier parent. Son nom reprend celui du projet, en minuscules et sans accent. Tu n’as pas à choisir de langage : décris ce que tu veux construire dans un premier objectif. Tant que le dépôt ne contient que son README, le PM choisit la stack la plus simple adaptée à la description et la justifie dans son plan, que tu valides. Le développeur crée ensuite la structure minimale avec un premier test. Un dossier existant n’est jamais réutilisé.

- **Avec GitHub** : coche **Créer aussi le dépôt sur GitHub**. Local AI Team lance `gh repo create --private` et pousse le premier commit. Le projet fonctionne ensuite comme un clone GitHub : workflow, issues et PR. Si GitHub refuse, le dossier créé est supprimé et rien n’est enregistré.
- **Sans GitHub** : le dépôt reste sur ta machine. Un dossier Git existant sans remote fonctionne de la même façon. Les agents développent, testent et relisent comme d’habitude. Sur une mission prête, **Intégrer dans le dépôt** ajoute le commit relu à la branche `main`, comme une PR fusionnée, après ta validation. L’intégration se fait uniquement en avance rapide : si la branche a avancé ou si des modifications locales gênent, rien n’est changé et la mission l’explique. Le workflow GitHub, les issues et la publication automatique d’un objectif demandent GitHub.
- **Relier à GitHub plus tard** : dans **Dépôts**, un dépôt local propose **Relier à GitHub**. Sans URL, `gh` crée un dépôt privé à ton nom ; avec l’URL d’un dépôt GitHub vide existant, la branche actuelle y est poussée. Le dépôt fonctionne ensuite comme un clone GitHub. Si l’envoi échoue, le dépôt reste local, sans remote à moitié configuré.

- **Agents**. Installe le moteur que tu veux utiliser parmi Claude Code, Codex, GitHub Copilot et Ollama. Connecte-toi dans le CLI du fournisseur si nécessaire. Tu peux choisir le modèle par agent, mission ou planification. Pour Codex, les suggestions viennent du catalogue local du CLI lorsqu’il est disponible. Tu peux aussi saisir un identifiant ou laisser le CLI choisir son modèle par défaut.
- **GitHub**. Pour accéder aux issues et aux PR, le remote `origin` du dépôt doit pointer sur `github.com`. Connecte GitHub CLI avec `gh auth login`. Pour cloner un dépôt privé en HTTPS, configure aussi l’authentification de Git, par exemple avec `gh auth setup-git`.
- **Tests en conteneur**. Le moteur Docker ou Podman doit fonctionner et l’image choisie doit être disponible localement. `npm run doctor` vérifie la disponibilité des outils, l’authentification de GitHub CLI et l’accès au moteur.

Le service démarre sans projet d’exemple. `npm run preview` génère `dist/Local-AI-Team-apercu.html`, un aperçu simulé hors ligne utilisable sans compte. Chaque exécution de la CI le publie aussi en artefact. Pour exécuter des missions réelles, utilise le service local et crée un projet.

## Sauvegarder la base avant une mise à jour

Arrête le serveur et conserve une copie du répertoire de données complet. La commande suivante crée en plus une copie SQLite cohérente de la base principale et vérifie son intégrité. Elle refuse un dossier de destination existant. Adapte le chemin si le serveur utilise encore `atelier.sqlite` ou un répertoire personnalisé.

```sh
npm run db:snapshot -- .data/local-ai-team.sqlite .data/avant-migration
```

Au démarrage, le serveur applique les migrations SQL dans une transaction. Il enregistre les versions dans `schema_migrations` et refuse une version inconnue. Drizzle décrit les tables et construit les lectures des métadonnées, des entités et des embeddings. La connexion `node:sqlite` exécute les requêtes. Les index FTS5 restent facultatifs.

Pour tester une restauration sans écraser les données courantes, crée un autre dossier à partir de la sauvegarde. La commande de copie ne démarre aucun agent.

```sh
npm run db:snapshot -- .data/avant-migration/local-ai-team.sqlite .data/restauration
```

Pour revenir à la version précédente, arrête le service, rétablis le code précédent et restaure le répertoire complet sauvegardé dans un emplacement neuf. Pointe `LOCAL_AI_TEAM_DATA_DIR` sur cet emplacement avant de redémarrer. Une copie de la seule base principale ne contient ni la base de l’assistant, ni les révisions Git, ni les médias. Ne mélange pas les fichiers SQLite restaurés avec les journaux WAL d’une autre base.

## API NestJS et Fastify

NestJS et Fastify servent toutes les routes en local et dans Docker. Lance une seule instance par répertoire de données. Le worker ouvre la base SQLite existante. Les dépendances de l’API et de l’interface sont verrouillées dans le `package-lock.json` racine.

Les contrôleurs sont protégés par défaut. Les ressources publiques, la session, la connexion, la déconnexion et le retour OAuth sont déclarés explicitement. Les actions passent par `POST /api/action`. Les flux SSE et vidéo gardent une réponse HTTP ouverte pour envoyer les données au fil de l’eau.

`npm run test:nest` vérifie les contrats HTTP sur une base temporaire avec Fastify en mémoire. `npm test` couvre les parcours métier avec les mêmes contrôleurs.

## Déployer sur un serveur

Sans configuration, le service reste en mode local : écoute sur `127.0.0.1`, sans mot de passe. Pour l’utiliser depuis un navigateur distant, active le mode serveur. Lis d’abord le [modèle de menace](SECURITY.md#mode-serveur).

```sh
# Saisie masquée, pour garder le mot de passe hors de l'historique du shell (bash ou zsh).
printf 'Mot de passe : '; read -rs LOCAL_AI_TEAM_PASSWORD; echo; export LOCAL_AI_TEAM_PASSWORD
LOCAL_AI_TEAM_MODE=server LOCAL_AI_TEAM_HOST=127.0.0.1 LOCAL_AI_TEAM_PUBLIC_URL=https://equipe.example.com npm start
```

| Variable | Rôle |
| --- | --- |
| `LOCAL_AI_TEAM_MODE` | `server` active l’authentification. `local` par défaut. |
| `LOCAL_AI_TEAM_PASSWORD` | Obligatoire en mode serveur, 12 caractères au moins. |
| `LOCAL_AI_TEAM_HOST` | Adresse d’écoute en mode serveur, `0.0.0.0` par défaut. Garde `127.0.0.1` si le reverse proxy tourne sur la même machine. Une adresse non locale est refusée hors mode serveur. |
| `LOCAL_AI_TEAM_TOKEN` | Facultatif. Jeton des clients sans navigateur (MCP), 32 caractères au moins, par exemple `openssl rand -hex 32`. |
| `LOCAL_AI_TEAM_PUBLIC_URL` | Adresse publique utilisée dans les liens des webhooks. Sans elle, ces messages ne contiennent pas de lien. |

Place le service derrière un reverse proxy HTTPS qui conserve l’en-tête `Host`, envoie `X-Forwarded-Proto: https` et ne met pas en tampon `/api/events`. Il doit servir Local AI Team à la racine d’un domaine. Exemple avec Caddy :

```
equipe.example.com {
  reverse_proxy 127.0.0.1:4317
}
```

Les sessions durent sept jours et prennent fin au redémarrage du service. Après cinq échecs en quinze minutes depuis une même adresse, les tentatives reçoivent `429`. La sélection de dossier macOS est désactivée : saisis les chemins tels qu’ils existent sur le serveur.

### Déployer avec Coolify

Le `Dockerfile` installe Node 22, Git, GitHub CLI, Claude Code et Codex, et démarre en mode serveur sur `0.0.0.0:4317` sous l’utilisateur `node`. Pour n’installer que certaines CLI, change l’argument de build `AGENT_CLIS`, par exemple `@anthropic-ai/claude-code`.

1. Crée une application depuis ce dépôt avec le build pack **Dockerfile**, le port `4317` et ton domaine en `https://`. Le proxy de Coolify fournit HTTPS.
2. Ajoute les volumes persistants : `/data` (base, mémoire, copies Git), `/repos` (tes dépôts de travail) et `/home/node` (connexions des CLI). Sans eux, tout est perdu au redéploiement. Avec un montage de dossier de l’hôte plutôt qu’un volume, donne-le à l’UID 1000.
3. Définis les variables, en secret pour les valeurs sensibles :

| Variable | Valeur |
| --- | --- |
| `LOCAL_AI_TEAM_PASSWORD` | Mot de passe de l’interface, 12 caractères au moins. |
| `LOCAL_AI_TEAM_PUBLIC_URL` | L’adresse du domaine, pour les liens des notifications. |
| `GH_TOKEN` | Fine-grained token GitHub limité à tes dépôts, avec les droits Contents, Pull requests et Issues en écriture. `gh` et Git l’utilisent sans connexion interactive, y compris pour cloner un dépôt privé. |
| `CLAUDE_CODE_OAUTH_TOKEN` | Jeton d’un an créé sur ton poste avec `claude setup-token` (abonnement Pro, Max ou supérieur). Une `ANTHROPIC_API_KEY` fonctionne aussi, facturée à l’usage. |
| `OPENAI_API_KEY` | Uniquement pour Codex avec une clé API. Avec un abonnement ChatGPT, connecte-toi une fois depuis le terminal Coolify avec `codex login --device-auth` : la connexion reste dans le volume `/home/node`. |

4. Déploie, puis lance `npm run doctor` dans le terminal du conteneur. Clone tes dépôts dans `/repos`, depuis le terminal ou avec **Créer un projet → Cloner une URL GitHub** et le dossier `/repos`.

L’image ne contient ni Docker ni Podman : choisis **Sur cette machine** dans **Dépôts → Tests et CI**. Les commandes de test s’exécutent alors dans le conteneur, qui doit contenir les outils de tes projets (Node y est déjà). Monter le socket Docker de l’hôte donnerait au service, et donc aux agents, un accès root à tout le serveur Coolify. Les agents voient les variables du conteneur, `GH_TOKEN` compris : limite ses droits au strict nécessaire.

## Ton premier objectif

1. Lance `npm run exercise` et sélectionne le chemin affiché dans **Créer un projet**. Ce dépôt temporaire contient deux tests dont un échoue sur le planning vide.
2. Sur l’accueil, clique sur **Préparer le projet**. Un seul écran réunit le diagnostic de la machine (ce que faisait `npm run doctor`), le moteur des agents, avec ceux détectés en tête, et la commande de test, pré-remplie quand elle est reconnue dans le dépôt. Un message de test vérifie le moteur avant la création du développeur et du relecteur. Les rôles existants sont conservés. Le relecteur peut aussi préparer le plan. Pour un modèle local, sélectionne **Ollama · local** et choisis un modèle dans la liste locale. Le serveur contacte Ollama sur `127.0.0.1:11434`. Les autres moteurs suivent la configuration de leur CLI.
3. La commande `node --test` est reconnue. Garde le conteneur si Docker ou Podman est prêt, sinon choisis **Sur cette machine**.
4. Pour une première analyse en lecture seule, clique sur **Examiner mon dépôt**. Le brief tient compte du script de test Node quand il est présent. Pour passer au développement, écris dans **Que veux-tu faire ?** sur l’accueil : « Afficher Jour de repos quand le planning est vide ».
5. Lis le plan et clique sur **Lancer le développement**, ou ajuste-le avant. Si l’équipe pose une question, réponds-y d’abord. La page de mission montre les étapes, les tests, la revue et les modifications. **Intégrer dans le dépôt** ajoute ensuite le commit à ta branche.

Chaque objectif concerne un dépôt. Le PM prépare la prochaine livraison, le développeur la réalise et un autre agent la relit. Sur un dépôt GitHub, tu peux autoriser la publication en PR brouillon dès le brief.

### Que veux-tu faire ?

L’accueil d’un projet prêt affiche un seul champ de demande. Le service choisit la suite à ta place :

| Ta demande | Ce qui démarre |
| --- | --- |
| Une question (« Pourquoi… », « Comment… », ou une phrase qui finit par « ? ») | Une discussion avec le responsable du plan, dans le contexte du dépôt |
| `#42`, « issue 42 » ou le lien d’une issue GitHub | Une mission de code depuis cette issue |
| « PR 12 » ou le lien d’une pull request | La relecture de cette PR |
| Tout autre texte | Un objectif : le responsable prépare le plan, le développeur livre, un autre agent relit |

Le dépôt est celui que nomme le lien ou le texte, sinon le premier du projet. L’équipe est celle que les formulaires proposent par défaut : le Product Manager planifie, le développeur livre, le Tech Lead relit. Le sélecteur à côté du champ force une question ou un objectif. Les formulaires détaillés restent dans **Travaux**, qui regroupe les objectifs et les missions de code.

Dans **Réglages du projet**, **Demandes confiées depuis l’accueil** fixe la politique des objectifs : valider le plan avant le développement, ou laisser l’équipe exécuter le plan jusqu’à une PR brouillon. Une question posée par l’équipe dans son plan, ou une modification de la CI, attend toujours ta réponse.

### À décider

**À décider** (l’ancienne boîte de réception) rassemble ce qui attend ta réponse dans le projet : plans à valider, arbitrages, missions prêtes ou bloquées, puis les propositions des agents. Chaque proposition se retient ou s’écarte directement depuis la liste. Coche plusieurs propositions, ou **Tout sélectionner**, pour décider en une fois, y compris sur plusieurs projets avec **Tout afficher**. Au clavier : `j` et `k` pour naviguer, `Entrée` pour ouvrir, `x` pour sélectionner, `a` pour retenir, `e` pour écarter. Le compteur de la barre latérale additionne toutes ces décisions.

Renseigne un **critère de réussite** pour suivre un objectif sur plusieurs livraisons. Après la fusion de la PR ou l’application locale du patch, enregistre le résultat observé pour terminer l’objectif ou lancer une nouvelle planification. Si la PR est fermée sans fusion, choisis **Préparer une autre livraison**. L’agence conserve l’historique. Sur GitHub, une **commande de vérification** facultative s’exécute sur le commit fusionné avec le mode de test du dépôt. Un succès clôt l’objectif. Après un échec, tu peux **Relancer la vérification** sur le même commit.

L’accueil commence par ce qui s’est passé **depuis ta dernière visite**, sur tous tes projets de développement : missions à débloquer, missions prêtes à valider et livraisons, chacune comptée une fois dans son état actuel. Clique sur un compteur pour voir les éléments. Une visite se termine après 30 minutes sans activité : recharger la page garde donc le même récapitulatif, propre à chaque navigateur. Les missions confidentielles n’y figurent pas.

Viennent ensuite les décisions, avec la cause de chaque arrêt et **Relancer** quand une nouvelle tentative est possible, puis le travail en cours, avec la raison d’une attente de quota, et les cinq dernières livraisons.

Les chiffres sont repliés en bas de page. L’accueil suit aussi les fusions GitHub. La section **Productivité** compte les missions lancées au cours des 30 derniers jours selon leur état et affiche l’âge du plus ancien blocage ouvert. Elle mesure aussi le délai médian jusqu’au merge, les interventions manuelles et la part des missions fusionnées sur le commit proposé après revue sans reprise manuelle du code. Une relance des tests compte comme une intervention.

## Équipe et scripts de départ

La barre latérale d’un projet garde en haut ce qui sert chaque jour (**Accueil**, **À décider**, **Discussions**, **Travaux**) et range sous **Réglages** ce qui se configure une fois : agents, dépôts, workflow GitHub, planification, mémoire et activité.

Dans **Agents**, choisis un script Product Manager, Développeur, Tech Lead, QA ou Expert technique, puis adapte le rôle et les instructions au projet. Ces scripts sont des consignes éditables pour le modèle. Un agent peut être limité à certains dépôts. Sur Mac, Local AI Team empêche la mise en veille automatique pendant qu’un agent travaille, car elle interrompt ses appels. Un Mac dont le capot est fermé, ou dont l’écran est déjà éteint sur batterie, peut quand même s’endormir. Le temps de veille ne compte pas dans le délai des CLI. `LOCAL_AI_TEAM_KEEP_AWAKE=off` désactive ce comportement. Le délai maximal par appel au CLI vaut 5 minutes par défaut et se règle par agent (1 à 60 minutes), dans **Options avancées**. Une mission relancée après un dépassement de délai double ce délai pour elle seule, à chaque nouveau dépassement, jusqu’à 60 minutes : inutile de modifier l’agent pour une mission plus longue que les autres. Un agent, une planification ou un projet se supprime depuis sa fenêtre de configuration, sauf pendant une mission en cours ou si le workflow GitHub l’utilise.

### Tests détectés automatiquement

Quand une mission arrive sur un dépôt sans commande de test, Local AI Team la déduit des fichiers à la racine du commit proposé, puis l’enregistre pour les missions suivantes. Un dépôt qui réunit plusieurs projets dans des sous-dossiers (monorepo) n’est pas encore reconnu : configure ses tests à la main dans **Tests et CI**.

| Fichier | Commande | Image en conteneur |
| --- | --- | --- |
| `package.json` avec un script `test` | `npm test` | `node:22-alpine` |
| `pom.xml` | `mvn -q test` | `maven:3-eclipse-temurin-21` |
| `build.gradle` ou `build.gradle.kts` | `./gradlew test` ou `gradle test` | `gradle:8-jdk21` |
| `go.mod` | `go test ./...` | `golang:1-alpine` |
| `Cargo.toml` | `cargo test` | `rust:1-slim` |
| `pyproject.toml`, `setup.py`, `requirements.txt` ou des fichiers `test_*.py` | `python3 -m pytest` si pytest est déclaré, sinon `unittest` | `python:3.12-slim` |

Un dépôt créé par Local AI Team lance ces tests sur cette machine. Tout autre dépôt les lance dans un conteneur sans réseau, avec l’image indiquée, car personne n’a vérifié son code. Le journal signale la détection, et **Tests et CI** la montre : ton propre réglage la remplace et n’est jamais écrasé.

### Installation des dépendances

Le champ **Installation des dépendances** de **Tests et CI** lance une commande avant les tests, avec accès au réseau. La valeur `auto` lit les fichiers du commit :

- `package.json` avec des dépendances : `npm ci` s’il y a un `package-lock.json`, sinon `npm install`, toujours avec `--ignore-scripts` ;
- `requirements.txt` ou `requirements-dev.txt` : un environnement `.venv`, puis `pip install --only-binary=:all:`, placé en tête du `PATH` pendant les tests ;
- rien de déclaré : rien n’est installé.

Les paquets sont choisis par les agents : ils sont installés sans exécuter leur code d’installation, et le tech lead vérifie le nom et l’utilité de chaque nouvelle dépendance en revue. Un paquet qui a besoin de ses scripts d’installation demande une commande écrite à la main, par exemple `npm ci`. Le résultat est gardé en cache tant que ces fichiers ne changent pas : les 8 installations les plus récentes, dans la limite de 2 Go, réglable avec `LOCAL_AI_TEAM_DEPS_CACHE_MB`. En conteneur, l’installation tourne dans un premier conteneur avec réseau, et les tests dans un second sans réseau.

Maven, Gradle, Go et Cargo téléchargent eux-mêmes leurs dépendances quand les tests tournent sur cette machine. En conteneur, `auto` les télécharge avant, dans un dossier gardé en cache, sans lancer de test : Maven passe Surefire sur un filtre qui ne trouve aucun test, Gradle résout toutes ses configurations, Go compile ses tests sans les lancer, Cargo lance `cargo fetch`.

Un dépôt créé par Local AI Team reçoit `auto` avec ses tests détectés. Pour les autres, c’est toi qui l’actives.

### Outil absent de cette machine

Pour un dépôt créé par Local AI Team, si l’outil du projet manque, par exemple Go, les tests passent dans son image officielle. Local AI Team ne télécharge cette image qu’après ton accord, donné une fois dans **Tests et CI**, et seulement pour les images du tableau ci-dessus. **Mieux vaut installer l’outil** (`brew install go`) puis choisir **Sur cette machine** : les tests sont plus rapides, sans image de plusieurs centaines de Mo, et tu peux lancer le projet toi-même. Les messages de l’app le rappellent.

Le PM sait quels outils sont installés quand il choisit la stack d’un dépôt neuf, et il préfère l’un d’eux. Une commande introuvable sur cette machine est signalée comme un problème d’environnement : le développeur ne tente pas de corriger un code qui n’y est pour rien.

### Compétences des agents

Dans la fenêtre d’un agent, coche ses **compétences** : de courtes fiches de méthode ajoutées à son prompt, seulement à l’étape où elles servent. Un nouvel agent part avec celles de son rôle : celles du développement pour un développeur, celles de la revue pour un tech lead ou un QA. Un agent existant garde son choix.

| Étape | Compétence | Ce que l’agent fait en plus |
| --- | --- | --- |
| Développement | Tests et cas limites | Ajoute un test pour chaque comportement changé, écrit d’abord le test qui reproduit un bug, pense aux valeurs vides, aux bornes et aux échecs. |
| Revue | Revue sans bruit | Ne garde que les remarques dont il peut citer la ligne et décrire la panne, et ignore les faux positifs courants. Une revue sans remarque est valable. |
| Revue | Erreurs silencieuses | Cherche les `catch` vides, les erreurs changées en liste vide et les valeurs par défaut qui masquent une panne. |
| Revue | Tests du changement | Vérifie que les tests couvrent le comportement modifié, et ne demande des corrections que pour les manques critiques. |
| Revue | Motifs de sécurité | Signale les secrets en dur, les commandes shell ou requêtes SQL construites avec une entrée, le HTML non échappé, les URL et chemins fournis de l’extérieur, les routes sans contrôle d’accès. |

Les fiches sont adaptées d’[ECC](https://github.com/affaan-m/everything-claude-code) (licence MIT), réécrites en quelques lignes et sans ce que nos agents ne peuvent pas faire. Pour mesurer leur effet sur ton projet, utilise **Comparer avec une autre équipe** avec un relecteur qui les a et un autre qui ne les a pas.

Dans **Dépôts → Tests et CI**, configure le mode et la commande par dépôt. Les deux modes utilisent une copie temporaire du commit proposé.

- **Sur cette machine** utilise les outils installés et les droits de ton compte. Réserve ce mode aux dépôts de confiance. Pour Local AI Team, saisis `npm run check && npm test`.
- **Dans un conteneur** utilise Docker ou Podman, avec le réseau coupé. L’image et ses dépendances doivent être disponibles dans le stockage du moteur. Pour choisir Podman, démarre le service avec `LOCAL_AI_TEAM_CONTAINER_ENGINE=podman npm start`. Sur macOS, démarre au besoin la machine Podman avec `podman machine start`.

## Workflow de développement

1. Dans **Travaux**, lance une mission multi-dépôts (**Mission sans plan**) ou indique le numéro d’une issue d’un dépôt associé. Une mission depuis une issue récupère la branche GitHub par défaut dans une copie dédiée.
2. Avant le développement, Local AI Team vérifie la branche distante suivie, ou la branche du même nom sur `origin`. Si le clone est en retard, l’agent utilise le dernier commit distant dans une copie temporaire. Si des commits locaux restent à intégrer au distant, la mission attend une synchronisation. Les tests et la revue portent sur le commit proposé dans une copie isolée.
3. Les corrections sont automatiques par défaut : après un échec de test ou une revue bloquante, le développeur reprend le travail, puis le tech lead le vérifie. Une correction et sa revue forment une boucle (« Boucle 3/5 »). La validation du tech lead arrête les corrections. Chaque mission affiche le total des allers-retours et les blocages nouveaux, persistants ou résolus. Après 5 boucles sans validation par défaut (limite réglable de 0 à 5 dans le workflow du projet), la mission se met en pause avec un résumé des corrections et des problèmes restants ; **Continuer** relance une série avec des consignes facultatives sur le travail existant. Tu peux arrêter la mission pendant les boucles. La publication reste soumise aux mêmes validations. Si le moteur de conteneurs est indisponible et que la revue est favorable, Local AI Team conserve le patch. **Relancer les tests** reprend alors la même révision.
4. En mode manuel, tu relis la proposition et confirmes la création des PR en brouillon. Tu peux aussi télécharger les patchs depuis la mission.

```mermaid
flowchart TD
    A["Mission de développement"] --> B["Révision Git isolée"]
    B --> C["Tests configurés et revue"]
    C -->|Contrôles validés| D["Proposition prête"]
    C -->|Correction nécessaire| E["Nouveau passage du développeur"]
    C -->|Moteur indisponible et revue favorable| F["Relancer les tests sur la même révision"]
```

### Comparer deux équipes

Sur une mission de code à un seul dépôt, prête à valider ou renvoyée en correction, choisis **Comparer avec une autre équipe** avant toute publication. Sélectionne un autre développeur et un autre relecteur ayant accès au dépôt. La jumelle reprend le brief et le commit de départ de la proposition d’origine, même si la branche a avancé. Elle attend la disponibilité de ses agents, puis passe par le développement, les tests et la revue.

Depuis chaque mission, le tableau compare le verdict de revue, les tests, le nombre de fichiers et de lignes modifiés, les appels aux agents et le temps d’exécution cumulé hors file d’attente. La comparaison suspend la publication automatique des deux variantes. Publie manuellement la variante retenue. La publication annule l’autre variante et consigne le choix dans le journal de l’équipe.

### Relire une PR existante

Colle le lien de la PR dans **Que veux-tu faire ?**, ou, dans **Travaux → Relire une PR**, sélectionne le dépôt puis une PR ouverte. Le formulaire affiche jusqu’à 100 PR récentes et signale les brouillons. La saisie du numéro reste possible si la liste est indisponible ou si la PR recherchée n’y figure pas. L’agent relit le diff du commit actuel et prépare un commentaire que tu peux publier après validation.

### Façon de développer

Dans **Agents › Options avancées**, **Façon de développer** vaut **Automatique** pour un nouvel agent : sur une mission à un seul dépôt, Codex travaille dans une copie Git, dont le bac à sable n’a pas de réseau. Les autres moteurs, et Codex sur une mission à plusieurs dépôts, avancent outil par outil. Le mode natif de Claude Code, moins isolé, n’est jamais choisi automatiquement. Un agent enregistré avant ce réglage garde son comportement, affiché dans le formulaire, jusqu’à ce que tu le changes.

### Développer dans une copie Git

Pour un agent Codex ou Claude Code, choisis **Copie Git native**, ou **Automatique** pour Codex. Ce mode s’applique aux missions à un seul dépôt ; les autres passent outil par outil. L’agent natif modifie une copie temporaire du commit de départ. Local AI Team extrait le diff de la copie et le soumet aux tests et à la revue habituels. Aucun push n’est effectué depuis cette copie.

Codex peut lancer des tests dans son bac à sable d’écriture, avec le réseau coupé. Claude Code s’exécute sur l’hôte avec les seuls outils Read, Edit, Write, Glob et Grep. Son isolation est plus faible que celle de Codex. En l’absence de bac à sable système, ses outils de fichiers peuvent accéder à des chemins hors de la copie Git. Claude Code ne dispose d’aucun shell, même pour lancer les tests. Configure le mode de test **Conteneur** du dépôt pour que Local AI Team vérifie ensuite le diff dans Docker ou Podman sans réseau. Réserve ce mode aux dépôts de confiance.

En mode natif Claude Code, les tests configurés en mode **Local** sont ignorés (`skipped`). Sur une PR ouverte par l’équipe, les Check Runs renseignés dans **Tests et CI** les remplacent alors (voir **Niveaux d’autonomie**). Une correction déclenchée depuis une PR GitHub existante échoue alors à l’étape des tests, car elle exige un résultat `passed`.

Le mode **Outil par outil** fonctionne avec Claude Code, Codex, Copilot ou Ollama. Le même moteur d’outils permet de rechercher des fichiers dans le commit sélectionné, de lire des extraits, de modifier du texte et de lancer les tests configurés sur une copie éphémère. Chaque retour est renvoyé au modèle, une action par appel, dans la limite de 20 étapes par passage. Une lecture rend 120 lignes au plus, et le modèle reçoit la liste des plages déjà lues. Si la limite est atteinte, les modifications en cours sont conservées : **Relancer** reprend au même point avec 20 étapes de plus, tant que le commit de départ n’a pas changé. Le service appelle les modèles. Les tests s’exécutent dans Docker ou Podman sans réseau. Pour cette boucle, configure un dépôt avec un mode de test **Conteneur** et une image locale.

Le mode **Sélection de fichiers** reste disponible : l’agent choisit les fichiers à lire, puis propose le changement en un passage. Pour celles-ci, Local AI Team prépare et publie une PR par dépôt modifié.

## Niveaux d’autonomie

Dans **Workflow GitHub**, choisis les développeurs, le relecteur, les dépôts et les issues à prendre en charge. Par défaut, le workflow prend les issues portant le label configuré. L’option **Issues ouvertes non assignées** permet de traiter le backlog sans ajouter de label. Les issues verrouillées et les propositions du PM publiées depuis la boîte de réception restent hors de cette sélection automatique. Seules les issues ouvertes par le propriétaire du dépôt, un membre de l’organisation ou un collaborateur sont prises : sur un dépôt public, n’importe qui peut ouvrir une issue, et son texte arrive dans les prompts des agents. Pour confier aux agents l’issue d’une autre personne, relis-la puis pose le label de prise en charge. **Vérifier maintenant** déclenche un contrôle immédiat. Le service vérifie aussi toutes les minutes environ quand il tourne.

| Mode | Fonctionnement |
| --- | --- |
| Manuel | Tu déclenches la mission et valides la publication. |
| PR en brouillon | Local AI Team prend les issues éligibles. Le développeur ouvre la PR en brouillon dès que les tests passent, puis le tech lead la relit sur GitHub. Validée, elle sort du brouillon et t’attend. |
| Jusqu’au merge | Local AI Team ouvre une PR prête pour la revue, attend les contrôles CI configurés et les règles GitHub, puis demande un squash merge du commit relu. |

En mode **PR en brouillon**, l’équipe travaille comme dans un dépôt partagé :

1. Le développeur pousse sa branche et ouvre la PR en brouillon dès que les tests passent. La description reprend son résumé, les résultats des tests et `Closes #N`, pour que le merge ferme l’issue.
   Si aucun test local n’a réussi, par exemple sans commande configurée ou en mode natif Claude Code, la mission attend les Check Runs renseignés dans **Tests et CI** sur le commit poussé, 20 minutes au plus. Leur résultat compte comme celui des tests : le tech lead le reçoit, et un échec renvoie au développeur la fin du journal de la CI.
2. Le tech lead publie sa revue sur la PR, attachée au commit relu : sa conclusion en texte et ses remarques en commentaires sur les lignes du diff, comme une revue humaine. Une remarque hors du diff reste dans le texte, et si GitHub refuse une ligne, toute la revue y est reprise. Avec un seul compte GitHub CLI, c’est une revue de type commentaire : GitHub interdit d’approuver sa propre PR.
   Il ne se limite pas au diff. Il reçoit, au commit relu, l’arborescence, `package.json`, les workflows CI, les fichiers qui citent ceux modifiés et un diff élargi. Il peut ensuite lister, chercher et lire d’autres fichiers en deux étapes au plus, une seule pour un gros diff. Avec Claude Code, chaque étape continue la même conversation : seules les nouvelles lectures sont envoyées, et le reste est relu depuis le cache de Claude, puis la conversation est supprimée. Les autres moteurs renvoient tout le contexte à chaque étape. Après une correction, il relit les changements depuis sa dernière revue et vérifie ses remarques. Cette revue de contrôle passe sur Sonnet quand le tech lead utilise Opus. La proposition entière est relue en mode **Jusqu’au merge**, si la base a changé ou sur **Redemander une revue**. Il n’exécute rien et n’a accès ni aux fichiers `.env`, ni aux clés, ni aux liens symboliques. La revue publiée liste les fichiers transmis. Pour une PR existante, Local AI Team récupère son commit dans une copie temporaire et, à défaut, relit le diff seul.

   Si un agent natif est interrompu (délai, quota, erreur), les fichiers déjà modifiés sont conservés quand ils forment un diff valide. **Relancer** lui fait continuer ce travail, et une pause de quota le reprend à la réouverture.

   Le diff d’une mission est limité à 200 000 octets. Au-delà, le travail est conservé et **Relancer** demande au développeur de le réduire. Un relecteur Ollama est limité à 65 000 caractères.
3. S’il demande des corrections, le développeur pousse un nouveau commit sur la même PR, que le tech lead relit à son tour. S’il valide en laissant des suggestions ou des remarques par ligne, la PR te revient avec elles et **Traiter les remarques du TL** les envoie au développeur. Dans **Workflow**, l’option de traitement automatique des suggestions lui fait faire ce passage avant ta revue, au prix d’un développement et d’une revue de plus. À chaque commit poussé, il répond dans la conversation de la PR. Après deux passages, la PR attend ton intervention.
4. Quand le tech lead valide, la PR sort du brouillon et tu reçois une notification. Le merge reste à toi. Si aucun test n’a réussi, ni local ni sur GitHub, la PR reste en brouillon et la mission affiche **Validée sans test** : vérifie-la avant de fusionner.

Tant que la PR n’est pas fusionnée, la page de la mission propose deux actions, même si le workflow a changé depuis :

- **Traiter les remarques du TL** renvoie au développeur la dernière revue complète : texte, remarques par ligne et suggestions. Il pousse sa correction sur la PR et y répond. S’il ne change rien, il explique pourquoi dans la conversation de la PR.
- **Redemander une revue** fait relire au tech lead le commit actuel de la PR, sans nouveau passage du développeur ni des tests. La nouvelle revue est publiée sur la PR.

Juste avant d’ouvrir la PR, l’issue est relue : si elle a été modifiée ou ne remplit plus les conditions de prise en charge, rien n’est publié et le workflow passe en **bloqué**. Une modification de la CI passe toujours par une validation manuelle.

Avant d’activer le merge autonome, configure une branche GitHub protégée, autorise le squash merge sur le dépôt et renseigne les noms exacts des Check Runs requis dans **Tests et CI**. Le workflow contrôle le SHA exact du commit, exige le succès de ces checks et s’arrête si GitHub demande une revue humaine. Une absence de check maintient la PR en attente. Un échec CI entraîne un arrêt consultable dans la mission. Les modifications de la configuration CI passent par une validation manuelle. En merge autonome, les issues sont traitées une à la fois par projet. Une mission autonome correspond à une issue et à un dépôt.

**Mettre en pause** bloque les nouvelles actions GitHub du workflow. Les opérations déjà lancées peuvent terminer. Le workflow revérifie l’éligibilité et le contenu de l’issue avant de publier ou de fusionner. En mode **Issues ouvertes non assignées**, assigner l’issue pendant son traitement bloque la publication autonome. Une modification de politique exige également un nouveau déclenchement pour les anciennes missions.

### Plusieurs développeurs

Le workflow peut avoir une équipe de développeurs et un seul relecteur. Chaque issue prise en charge est confiée à un développeur disponible : il ne travaille pas déjà, son moteur n’est pas au quota de l’abonnement et il peut lire le dépôt. Le workflow préfère un moteur que les autres missions n’utilisent pas, puis garde le même développeur jusqu’à la fin de la mission, corrections comprises. La mission indique qui l’a prise.

**Missions en parallèle** fixe combien d’issues avancent en même temps, de 1 à 4. Le réglage est à 1 par défaut, et toujours à 1 en merge autonome. Le relecteur n’est réservé que pendant ses revues : il relit les missions une par une, dans l’ordre de la file, pendant que les développeurs continuent. Une mission qui attend sa revue affiche **En attente de revue**. Le relecteur ne peut pas être aussi développeur du workflow.

Quelques limites :
- Des développeurs sur le même moteur partagent le même abonnement : ils épuisent le quota plus vite sans aller plus vite. Le gain vient du mélange des moteurs, par exemple Claude Code et Codex.
- Ollama traite les demandes une par une sur une même machine.
- Deux PR ouvertes en même temps sur le même dépôt peuvent entrer en conflit : c’est toi qui fusionnes, et **Mettre à jour la branche** de GitHub règle les cas simples.
- Chaque mission lance ses tests dans son propre conteneur : prévois la mémoire et les processeurs en conséquence.

### Retours GitHub et quotas

En mode **Jusqu’au merge**, l’option de correction autorise un passage supplémentaire sur la PR existante, après l’échec d’un contrôle requis ou une demande de corrections. Le développeur reçoit les demandes de changement et les commentaires du propriétaire, des membres et des collaborateurs du dépôt, jamais ceux d’autres comptes, ainsi que les annotations et, lorsqu’ils sont disponibles, des extraits des logs d’échec Actions. La correction doit passer les tests en conteneur et la revue interne avant publication. GitHub vérifie de nouveau le commit, la CI et les règles de revue avant le merge. L’attente d’une approbation humaine ne déclenche pas de correction.

La section **Abonnements et quotas** du workflow montre, pour chaque CLI, les appels du jour sur tous tes projets et la part de ce projet, l’état du moteur et les limites d’abonnement atteintes sur 7 jours. Elle indique aussi, par agent, les missions traitées et celles fusionnées au premier passage. Le réglage facultatif **Réserver une part de ton quota** limite les appels par jour de ce projet, Ollama en local exclu, pour garder du quota pour tes autres usages. Quand un CLI signale sa limite d’usage, Local AI Team met ce moteur en pause pour tout le service. Les missions concernées restent en file, sans échec, et reprennent après l’heure de reset annoncée, dans le fuseau indiqué par le CLI, ou au bout de 30 minutes si le message n’en donne pas. Une mission reprend à l’étape atteinte : la revue seule si les patchs sont testés, ou l’étape en cours du développement agentique avec ses éditions, tant que le commit de base n’a pas changé. **Reprendre maintenant** lève la pause plus tôt. Une correction de PR en pause ne consomme pas son unique essai. Les tokens mesurés et le coût indiqué par Claude Code, en équivalent API, restent enregistrés mais ne sont pas affichés : avec un abonnement, ils ne correspondent pas à une dépense.

## Faire évoluer Local AI Team avec Local AI Team

1. Versionne Local AI Team dans ton dépôt GitHub et associe son clone comme projet réel.
2. Configure deux agents à partir des scripts **Développeur** et **Tech Lead**.
3. Configure les tests du dépôt avec la commande `npm test`. La CI incluse expose un contrôle GitHub nommé `tests`. Configure-le sur la branche protégée si tu choisis le merge autonome.
4. Marque une petite issue de Local AI Team avec `local-ai-team-ready`. Commence en **PR en brouillon** pour examiner le premier changement et sa revue.

## Mémoire du projet

Local AI Team sélectionne les extraits de notes, les leçons validées et les entrées du journal selon le brief, les dépôts et les chemins de fichiers connus. Les leçons liées à un chemin exact passent en premier, suivies de celles liées à un fichier du même dossier, sauf à la racine du dépôt. Le classement textuel et sémantique départage les leçons de même priorité. Le mode natif reçoit aussi un index des leçons par chemin, dès son premier passage. Cet index commence par les leçons sélectionnées et contient au plus quatre chemins par leçon, 40 associations et 8 000 caractères. L’index complet est fourni dans un fichier temporaire de la copie Git, que l’agent peut consulter et qui n’entre pas dans le diff. MCP transmet le contenu sélectionné, y compris les détails du journal. Les revues humaines, les fermetures de PR sans fusion et les échecs de vérification après fusion alimentent aussi ce journal. Le classement textuel utilise SQLite FTS5 quand il est disponible et une recherche par mots sur les autres builds de Node.

Au démarrage, définis `LOCAL_AI_TEAM_EMBED_MODEL` (par exemple `nomic-embed-text`) pour combiner le classement par mots avec la similarité sémantique au brief. Ollama doit servir ce modèle sur `127.0.0.1:11434`. Les embeddings des documents sont calculés par lots et mis en cache dans SQLite par projet, type, contenu et modèle. Chaque lot terminé est réutilisable dès la recherche suivante. Si aucun lot n’aboutit dans le délai, la recherche suivante en envoie de plus petits. Sans cette variable, ou si Ollama échoue ou dépasse cinq secondes, la recherche conserve les priorités par chemin et le classement par mots.

- **Contexte du projet** : dans **Mémoire → Contexte du projet** ou les réglages du projet, donne un site, un dépôt et tes explications. L’agent choisi les analyse et rédige une fiche. Après ta relecture, elle ouvre les notes partagées. Une nouvelle analyse remplace cette fiche sans toucher au reste. Le site sert aussi à la charte automatique.
- **Notes partagées** : contexte, architecture, glossaire. Tu les rédiges dans **Mémoire**. Les agents en reçoivent les 16 000 premiers caractères.
- **Leçons** : conventions, pièges et décisions durables. Les agents en proposent à la fin de leurs analyses, développements et revues. Tu peux valider, ajouter ou retirer des leçons. Les agents reçoivent jusqu’à 40 leçons validées.
- **Journal de l’équipe** : analyses rendues, propositions retenues ou écartées, missions, revues, issues, PR publiées et merges. Les agents reçoivent jusqu’à 25 événements récents. Les décisions sur les leçons restent consultables dans le journal. L’archive Markdown est conservée dans `.data/<projet>-journal.md`.

Chaque analyse, discussion, objectif et mission affiche **Mémoire transmise** : les leçons, sections de notes et entrées du journal reçues par les agents, marquées **Pertinent** quand elles sont retenues par correspondance de mots ou par proximité sémantique, ou **Récent** quand elles complètent le contexte. Une leçon qui s’est propagée à tort se repère ainsi dans les missions qui l’ont reçue.

Quand une mission touche un fichier, les agents reçoivent aussi les remarques faites en revue sur ce fichier par des missions précédentes. Au premier passage du développeur, quand les fichiers ne sont pas encore connus, les remarques dont le chemin ou le texte ressemble au brief sont proposées. « Transmis parce que… » indique le fichier concerné et la mission d’origine. Ces remarques prennent au plus un quart de la place réservée aux leçons. Une remarque déjà couverte par une leçon active ou écartée n’est pas transmise, ni celles d’une mission confidentielle.

Dans **Mémoire**, chaque leçon validée affiche ses transmissions, les fusions au premier passage et les missions où la revue a demandé des corrections. Une mission compte une fois par leçon, comme **Pertinent** si au moins un passage la marque ainsi, sinon comme **Récent**. Ces chiffres décrivent une corrélation à partir de l’historique disponible. Les missions confidentielles sont exclues du bilan et de la détection des remarques récurrentes.

Quand des remarques de revue formulées de façon similaire apparaissent dans au moins trois missions distinctes du projet, **Mémoire** propose une leçon à valider avec les liens vers les missions. Les mots de liaison et les terminaisons sont ignorés, et une consigne négative n’est jamais rapprochée de son contraire. La leçon est rattachée au dépôt quand toutes les missions le partagent. Les quasi-doublons sont signalés par similarité de vocabulaire. Choisis la leçon à conserver et confirme la fusion. La fusion conserve la portée globale si l’une des leçons est globale et reporte les contradictions sur la leçon conservée. Tu peux aussi confirmer qu’une leçon en remplace ou en contredit une autre. Les leçons fusionnées ou remplacées restent consultables dans l’historique et sortent des transmissions. **Rétablir** les remet à valider.

En validant le plan d’un objectif qui requiert une décision, tu peux conserver la réponse dans la mémoire. Renseigne son auteur, sa raison et les alternatives écartées dans **Fiche de décision**. La raison et les alternatives sont limitées à 1 200 caractères chacune. Sa date est enregistrée à la validation. La fiche est consultable dans **Mémoire** et accompagne la décision quand les agents la reçoivent, avec les 500 premiers caractères de la raison et des alternatives.

Une leçon est rattachée aux fichiers qu’elle cite, ou à ceux modifiés par la mission qui l’a proposée. Chaque heure, Local AI Team compare ces fichiers à l’historique des clones locaux. Après trois commits sur ces fichiers depuis sa validation, ou si tous ont disparu, la leçon passe dans **Leçons à revalider** et le journal le signale. Les agents la reçoivent alors avec l’avertissement « À revalider ». **Toujours valable** la confirme et repart de ce jour, **Retirer** l’écarte.

### Partager la mémoire

Dans **Mémoire › Partager la mémoire**, **Exporter** télécharge les notes et les leçons retenues en Markdown. Versionne ce fichier dans `.local-ai-team/memoire.md` d’un dépôt du projet. Sur une autre installation, **Importer depuis un dépôt** lit ce fichier au dernier commit : les leçons inconnues arrivent à valider, et les notes ne remplacent que des notes vides. Si tes notes diffèrent, elles restent inchangées. Le partage conserve le texte des décisions jusqu’à 1 200 caractères. Les détails de la fiche restent dans le projet qui l’a enregistrée.

### Notifications

Sur macOS, Local AI Team affiche une notification quand une décision t’attend : mission prête à valider en mode manuel, arbitrage demandé par un objectif, résultat d’analyse dans **À décider**, échec de mission ou de vérification, PR fermée sans fusion, leçon à revalider, compte Google à reconnecter. Chaque notification mène à l’élément concerné, dans le bon projet, et non à une liste. Pour recevoir les mêmes événements ailleurs, définis `LOCAL_AI_TEAM_WEBHOOK_URL` avec une URL HTTPS : le service y envoie un JSON dont le champ `text` convient aux webhooks entrants de Slack, avec le lien vers la page concernée. `LOCAL_AI_TEAM_NOTIFY=off` désactive les notifications.

### Mémoire dans tes sessions Claude Code ou Codex

`dist/apps/mcp/main.js` expose la mémoire du projet en MCP (stdio) aux agents que tu lances toi-même dans un terminal. Il interroge le service local, qui doit tourner (`npm start`), et retrouve le projet à partir du dossier courant de la session.

```sh
claude mcp add --scope user local-ai-team -- node /chemin/vers/local-ai-team/dist/apps/mcp/main.js
codex mcp add local-ai-team -- node /chemin/vers/local-ai-team/dist/apps/mcp/main.js
```

| Outil | Effet |
| --- | --- |
| `project_memory` | Notes, leçons validées et journal les plus utiles pour la tâche décrite, avec les mêmes règles de sélection que les missions. |
| `list_lessons` | Leçons validées, dont celles à revalider, et nombre de leçons en attente. |
| `propose_lesson` | Ajoute une leçon **à valider** dans **Mémoire**. Elle n’entre en mémoire qu’après ta décision. |

Le serveur MCP n’écrit rien d’autre. Pour un service sur un autre port, définis `LOCAL_AI_TEAM_PORT` dans la configuration MCP.

Pour un service en [mode serveur](#déployer-sur-un-serveur), définis dans la configuration MCP `LOCAL_AI_TEAM_URL` (par exemple `https://equipe.example.com`) et `LOCAL_AI_TEAM_TOKEN`, avec la même valeur que sur le serveur. HTTPS est exigé pour envoyer le jeton à une adresse distante. Les chemins des dépôts sont ceux du serveur : précise le paramètre `project` si le dossier courant n’y correspond pas.

## Issues créées par les agents

Active la préparation de propositions d’issues dans la configuration d’un agent. L’analyse peut préparer jusqu’à trois brouillons, à traiter un par un.

- **Garder pour plus tard** place la proposition dans la liste dédiée de la boîte de réception.
- **Lancer dès que disponible** crée ou réutilise l’issue GitHub et met le développement en file. Pour un dépôt couvert par le workflow autonome du projet, Local AI Team applique le label de prise en charge et utilise le duo et le mode configurés. En mode manuel, l’outil prépare la mission pour ta validation.
- **Écarter** mémorise ton choix et son motif facultatif pour les futures analyses.

Si un brouillon manque à une ancienne analyse ou qu’il reste un dépôt à choisir, utilise **Récupérer un brouillon** lorsque l’action est disponible.

## Analyses et stockage

Avec Claude Code, Codex et Ollama, les analyses, plans et revues répondent dans un format JSON imposé par un schéma, puis le service les remet en Markdown. Copilot répond en Markdown balisé.

Une analyse PM peut partir à la demande, à heure fixe ou **Dès que l’agent est disponible**. Ce dernier déclenchement exécute la planification une seule fois. Le bouton **Lancer maintenant** réutilise ses consignes, son agent et son modèle sans consommer le créneau récurrent suivant. Si la planification récurrente est en pause, ce lancement manuel la laisse en pause et conserve son éventuelle occurrence en attente. Ses résultats arrivent dans la boîte de réception et peuvent devenir une issue GitHub après validation. L’analyse peut inclure les titres et labels des issues ouvertes du dépôt.

Les analyses manuelles, planifiées et les plans d’objectif lisent les fichiers suivis par Git au commit analysé. Elles reçoivent les derniers commits, une liste de fichiers, les README, `package.json`, `CONTRIBUTING.md`, les Markdown de `docs/` et `architecture/` et les fichiers de `.github/workflows/`. Avant l’analyse, l’agent choisit jusqu’à 16 fichiers selon la mission : cet appel supplémentaire au moteur compte dans le quota. Les contenus partagent un budget de 120 000 caractères, réparti entre les dépôts (12 au maximum). Un fichier qui dépasse sa part est transmis en extrait. La page de l’analyse liste les fichiers lus, tronqués et écartés. Les secrets et les chemins refusés ne sont jamais lus. Si la sélection échoue, l’analyse continue avec le contexte de base ; un quota atteint la met en attente. Après le premier passage, une analyse planifiée reçoit le delta et les seuls fichiers choisis. L’audit Sécurité confidentiel garde ses extraits bornés. En phase de développement, l’agent peut demander le contenu complet des fichiers texte sélectionnés, dans la limite de 18 000 octets par fichier.

L’interface suit le flux `/api/events` et se met à jour à chaque changement d’état, sans interrogation périodique. Les sections ouvertes, le focus, le texte en cours de saisie et la position de défilement sont conservés.

Une analyse, une mission de code ou une revue passe en file d’attente dès qu’un de ses agents est occupé. Une mission de code réserve ses deux agents jusqu’à la fin de son passage. Plusieurs missions peuvent avancer en parallèle quand elles utilisent des agents différents. Les missions en attente restent enregistrées au redémarrage du service. Une mission interrompue par un arrêt du service reprend au redémarrage à son étape enregistrée. Seule une mission dont la PR est déjà fusionnée passe en échec. Tu peux mettre une planification en pause sans perdre sa place dans la file.

Les CLI transmettent aux fournisseurs configurés le contexte de mission et les extraits de code nécessaires. Les projets, missions et éléments de mémoire sont enregistrés individuellement dans SQLite. Les nouvelles installations utilisent `.data/local-ai-team.sqlite`. Une base existante `atelier.sqlite` migre dans son fichier au démarrage. Les projets réels peuvent aussi être importés depuis `atelier.json`, qui est conservé. Les labels déjà configurés restent valides. Les notes Markdown et copies Git restent sous `.data/`. Utilise `LOCAL_AI_TEAM_DATA_DIR` pour changer l’emplacement. Les anciens noms `ATELIER_DATA_DIR` et `ATELIER_CONTAINER_ENGINE` restent acceptés.

Une correction repart de la dernière proposition et soumet le diff cumulé aux tests et à la revue. Les copies Git sont supprimées après publication ou lorsqu’une nouvelle proposition les remplace. Les copies orphelines sont nettoyées au redémarrage. Au-delà de 200 analyses terminées par projet, les plus anciennes disparaissent de l’activité. Les diffs des missions publiées les plus anciennes sont tronqués.

### Quand le travail des agents s’arrête

Un processus à part, le worker, exécute les missions. S’il s’arrête, l’interface reste ouverte. Un bandeau apparaît après quelques secondes avec la cause probable, ce que tu peux faire, le nombre d’arrêts de suite et le message technique. Les causes reconnues sont : une autre copie du service sur les mêmes données, un disque plein, un dossier de données protégé, une base illisible, un manque de mémoire et un worker figé.

Le worker redémarre seul. Après des échecs répétés, les essais s’espacent jusqu’à 30 secondes. **Relancer maintenant** n’attend pas le prochain essai et débloque un worker qui ne répond plus. Le bouton n’agit pas sur un worker qui répond. Au redémarrage, une mission en cours reprend à sa dernière étape enregistrée ; une analyse simple est marquée en échec et se relance à la main.

Après une mise en veille de la machine, le worker continue là où il en était, sauf si une autre copie du service a repris les données entre-temps. Un appel à un agent coupé par la veille peut quand même échouer : relance alors la mission.

Si le worker échoue dès le tout premier démarrage, le service s’arrête et affiche l’erreur dans le terminal.

### Suivre une mission dans les logs

Le service écrit une ligne JSON par événement sur sa sortie standard : le terminal de `npm start`, ou `docker compose logs`. Chaque ligne porte l’identifiant de la mission, celui qui figure à la fin de son adresse. Pour suivre une mission, garde les logs dans un fichier puis filtre-les :

```bash
npm start | tee service.log
grep '<identifiant de la mission>' service.log
```

| Événement | Ce qu’il indique |
| --- | --- |
| `request.end` | Action demandée, résultat et durée. Son champ `request` se retrouve sur le `job.queued` qu’elle a créé. |
| `job.queued`, `job.start`, `job.end` | Attente dans la file (`waitMs`), numéro de tentative, résultat. Une reprise après une pause indique `quota` ou `daily-limit`. |
| `step.start`, `step.end` | Étape, durée et catégorie d’échec : `quota`, `daily-limit`, `timeout`, `no-change` ou `error`. |
| `agent.call` | Moteur, modèle, durée et tokens d’un appel. |
| `service.ready`, `service.exit` | Démarrage ou arrêt inattendu de l’API ou du worker, avec son code de sortie ou son signal. |

Ces événements ne contiennent ni titre, ni consigne, ni code, ni message d’erreur : le détail d’un échec se lit dans la mission. Les autres lignes du service, comme une erreur interne, restent en texte libre : relis-les avant de partager un log.

### Fonctionnement dans la durée

- **Plafond quotidien** : quand la part de quota d’un projet est atteinte, ses missions, analyses et corrections attendent le lendemain (heure de la machine), ou un plafond plus élevé. Les autres projets continuent et aucun moteur n’est mis en pause. Une correction de PR ne consomme pas son unique essai.
- **Rétention** : les appels des jours passés sont additionnés par jour, mission, agent et modèle. Le détail du jour est conservé. Au-delà de 200 entrées de journal par projet, les plus anciennes sont archivées dans SQLite et restent trouvables par la mémoire des missions. Les bases existantes sont converties au premier démarrage.
- **Écritures** : seules les entités modifiées sont copiées et sérialisées, dans la même transaction que l’archivage.
- **Reprise** : chaque mission enregistre son étape (préparer, développer, tester, relire, publier). Après un redémarrage, elle reprend à cette étape. Un développement interrompu par l’arrêt recommence. Les PR, revues et commentaires déjà envoyés sont reconnus et ne sont pas renvoyés.

## Contribuer

Les contrôleurs sont dans `apps/api/src/`. Le superviseur lance l’API et le worker dans deux processus. Le worker assemble les services dans `apps/worker/runtime.ts`. Les composants Vue, les actions et les formulaires sont dans `apps/web/`. Le stockage se trouve dans `packages/database/`. Les règles communes des missions et les contrats de l’API sont dans `packages/missions/` et `packages/contracts/`.

| Commande | Résultat |
| --- | --- |
| `npm run dev` | Démarre l’interface, l’API et le worker sur `http://127.0.0.1:4318`, avec rechargement à chaque modification et des données séparées dans `.data-dev/`. |
| `npm run build` | Compile les modules TypeScript dans `dist/` et construit l’interface Vue. |
| `npm run test:nest` | Vérifie les contrats HTTP, les accès et les téléchargements. |
| `npm run check` | Vérifie la syntaxe des fichiers JavaScript. |
| `npm run typecheck` | Vérifie le projet complet en mode strict, composants Vue compris. Les types partagés de l’état sont dans `packages/core/types.d.ts`. |
| `npm test` | Exécute les tests avec de vrais dépôts Git temporaires et des doublures pour GitHub, les moteurs de conteneurs et les CLI. |
| `npm run test:e2e` | Vérifie la session, les filtres et les liens directs avec Chromium installé par Playwright. |
| `npm run verify:docker` | Construit l’image et vérifie la connexion et la persistance dans un volume temporaire. |
| `npm run benchmark` | Mesure les lectures et la réservation sur mille missions synthétiques. |
| `npm run preview` | Génère `dist/Local-AI-Team-apercu.html`, ignoré par Git. |

La CI exécute les contrôles hors benchmark sur les PR et sur les pushes vers `main`. Le projet est distribué sous licence MIT. [Guide de contribution](CONTRIBUTING.md)

### Analyses planifiées et audit Sécurité

Dans **Agents**, choisis le rôle **Sécurité**. La confidentialité stricte par défaut impose Ollama pour l’audit, le développement et la revue. Pour combiner Claude, Codex, Copilot et Ollama, choisis **Autoriser les moteurs externes**. Ces fournisseurs peuvent recevoir des alertes, du code et des corrections. Les anciens rapports stricts restent limités à Ollama. Après activation, enregistre à nouveau les planifications existantes pour autoriser les moteurs externes.

Dans **Planification**, sélectionne cet agent et une fréquence horaire, quotidienne ou hebdomadaire. Par défaut, seul le rapport local est produit. Sous **Sécurité · mises à jour Dependabot**, sélectionne un développeur et un relecteur distinct pour autoriser les PR brouillon sur les dépôts GitHub privés accessibles à toute l’équipe. Chaque rôle utilise le moteur de son agent et accepte un modèle spécifique à la planification. Configure les tests du dépôt et active les alertes Dependabot. Le serveur doit tourner au moment prévu.

Chaque passage examine jusqu’à 25 alertes Dependabot ouvertes par dépôt. Les alertes avec une version corrigée et un manifeste reconnu (Node, Python, Maven, Go, Rust, Ruby ou Composer) sont regroupées par dépôt. Les alertes déjà confiées à une mission sont ignorées, sauf en cas d’échec ou d’annulation. Par défaut, l’agent Sécurité relit la correction. La publication exige une revue favorable, des tests réussis sur le commit et des changements limités aux fichiers de dépendances concernés. Sinon, consulte la mission pour intervenir. Aucune fusion automatique. Les constats de code scanning restent à traiter manuellement.

Une planification en mode PM limite le nombre de propositions par passage et le volume en attente pour son agent dans le projet. Si le plafond est atteint, le passage est ignoré avant tout appel au modèle. Après le premier passage, l’analyse reçoit le delta entre les commits des clones locaux, les PR fusionnées, les issues GitHub ouvertes ou mises à jour et les motifs conservés sur les propositions écartées. Les sources GitHub indisponibles sont signalées.

Le rapport rassemble les lockfiles présents, les alertes ouvertes de Dependabot et de code scanning accessibles via GitHub, ainsi que des extraits bornés des fichiers source modifiés ou cités par les alertes au commit analysé. La présence d’un lockfile ne constitue pas un scan OSV. Les constats restent dans la boîte de réception locale. Une correction issue de ce rapport passe par deux agents distincts et peut être publiée en PR brouillon sur un dépôt GitHub privé.