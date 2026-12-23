# Installer, mettre à jour et déployer

[Documentation](README.md)

## Démarrer en local

Node.js 22.13 ou ultérieur et Git sont nécessaires. Le dépôt utilise les workspaces npm. QuickJS isole les scripts et Zod valide les données du suivi des missions.

```sh
npm ci
npm run doctor
npm start
```

Ouvre [Local AI Team](http://127.0.0.1:4317) et choisis **Créer mon projet**. Sélectionne un dossier Git déjà cloné, clone une URL GitHub dans un dossier parent ou ajoute un dépôt plus tard. Sur macOS, le bouton de sélection ouvre un dialogue. Ailleurs, saisis un chemin absolu. Le clone crée un sous-dossier portant le nom du dépôt et refuse d’écraser un dossier existant.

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

## Déployer sur un serveur

Sans configuration, le service reste en mode local : écoute sur `127.0.0.1`, sans mot de passe. Pour l’utiliser depuis un navigateur distant, active le mode serveur. Lis d’abord le [modèle de menace](../SECURITY.md#mode-serveur).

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
