# Architecture et fonctionnement technique

[Documentation](README.md)

## Vue d’ensemble

Local AI Team est un service Node.js qui tourne sur ta machine. Son interface web, servie sur `127.0.0.1:4317`, envoie ses demandes à l’API NestJS sur Fastify. Le serveur confie les analyses et missions aux agents (Claude Code, Codex, GitHub Copilot ou Ollama), applique leurs propositions dans des copies Git isolées, lance les tests dans un conteneur sans réseau, puis fait relire le résultat avant toute publication sur GitHub.

## Architecture

```mermaid
flowchart LR
  U["Interface Vue"] -->|"HTTP et SSE"| S["NestJS et Fastify"]
  S <-->|"IPC"| W["Worker"]
  W --> DB[("SQLite et Drizzle")]
  W --> R["Agents et modèles"]
  W --> G["Git, GitHub et tests"]
```

## Flux de données

1. Création d’un projet : le dépôt est sélectionné localement ou cloné depuis GitHub, puis enregistré dans la base SQLite `.data/local-ai-team.sqlite`.
2. Pour une analyse ou une mission, le serveur assemble le contexte : notes partagées, leçons validées, journal récent et extraits Git (documents, fichiers choisis par l’agent, derniers commits, liste des fichiers).
3. `packages/agents/runner.ts` envoie ce prompt au CLI choisi sur son entrée standard, ou à Ollama en local. Les réponses des CLI sont limitées à 200 Ko, et les analyses sont tronquées à 30 000 caractères.
4. Une mission de code applique les fichiers proposés dans des copies Git isolées, lance les tests dans un conteneur sans réseau sur la révision concernée, puis fait relire le diff et les résultats.
5. La publication passe par GitHub CLI (`gh`) : PR en brouillon, ou PR prête puis squash merge, selon le niveau d’autonomie choisi.

## Fichiers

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

## API NestJS et Fastify

NestJS et Fastify servent toutes les routes en local et dans Docker. Lance une seule instance par répertoire de données. Le worker ouvre la base SQLite existante. Les dépendances de l’API et de l’interface sont verrouillées dans le `package-lock.json` racine.

Les contrôleurs sont protégés par défaut. Les ressources publiques, la session, la connexion, la déconnexion et le retour OAuth sont déclarés explicitement. Les actions passent par `POST /api/action`. Les flux SSE et vidéo gardent une réponse HTTP ouverte pour envoyer les données au fil de l’eau.

`npm run test:nest` vérifie les contrats HTTP sur une base temporaire avec Fastify en mémoire. `npm test` couvre les parcours métier avec les mêmes contrôleurs.

## API de capacités

Le service prépare une API interne par projet ou assistant et par agent via `capabilitiesFor(projectId, agentId, module?)`. Le module explicite doit être actif sur le projet. Par défaut, le service choisit Dev lorsqu’il est actif, Communication pour les projets Communication seuls, et le contexte personnel pour l’assistant. Le contrat est défini dans [packages/capabilities/capabilities.d.ts](../packages/capabilities/capabilities.d.ts) et vérifié par `npm run typecheck`.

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

## Code mode

Dans l’assistant et le module Communication, un agent peut activer **Code mode** dans sa configuration. Au lieu de recevoir toutes les données dans son contexte, il écrit un court script JavaScript qui lit l’API de capacités, filtre et résume, puis renvoie seulement ce qui sert à la tâche. Pour trier 200 éléments, le modèle ne voit que les quelques lignes retenues.

Dans une **discussion**, l’agent en code mode écrit un script à chaque message avant de répondre : pour une question sur un fil de mails, il cherche les mails concernés, puis répond à partir du résultat. Les demandes de création d’événement passent par `calendar.proposeEvent` et attendent une validation dans la boîte de réception. Le module `github` reste réservé à Dev. Le script ne peut ni étiqueter, ni préparer de brouillon, ni créer d’autre proposition. Les mails confidentiels restent exclus, et le script s’affiche sous la réponse. S’il échoue, l’agent le dit au lieu de répondre sans les mails.

Le script s’exécute dans un bac à sable ([packages/agents/sandbox.ts](../packages/agents/sandbox.ts)) :

- **QuickJS** par défaut : un moteur JavaScript compilé en WebAssembly, lancé dans un worker thread du service. Le script n’y trouve que le langage et les fonctions de l’API : pas de réseau, de fichiers, de processus, de modules ni de minuteries. Rien à installer en dehors de `npm ci`, en local comme dans l’image Docker du mode serveur.
- **Conteneur** avec `LOCAL_AI_TEAM_SANDBOX=container` : Node dans Docker ou Podman, avec `--network=none`, système de fichiers en lecture seule, utilisateur sans droits, limites de mémoire et de processus. L’image par défaut est `node:22-alpine`, à charger avec `docker pull node:22-alpine`. `LOCAL_AI_TEAM_SANDBOX_IMAGE` en choisit une autre.

Le script ne parle qu’à l’API, par des messages JSON, et ne reçoit aucun secret. Il est arrêté au-delà de 30 secondes, 256 Mo, 200 appels à l’API ou 400 000 caractères de sortie. Son résultat est tronqué à 20 000 caractères. Une erreur repart vers l’agent, qui peut corriger le script deux fois. Les fonctions `propose…` créent des propositions à valider, et aucune fonction n’envoie ni ne publie. Le script, ses appels, sa durée, les caractères lus et transmis et une estimation des tokens évités sont affichés avec le résultat. `LOCAL_AI_TEAM_SANDBOX` accepte `auto` (défaut, QuickJS), `quickjs`, `container` ou `off`. L’ancienne valeur `process` utilise désormais QuickJS. En Dev, les agents gardent leur fonctionnement actuel : Claude Code et Codex lisent et modifient déjà le code eux-mêmes.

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

La CI exécute les contrôles hors benchmark sur les PR et sur les pushes vers `main`. Le projet est distribué sous licence MIT. [Guide de contribution](../CONTRIBUTING.md)
