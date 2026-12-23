# Mise à jour depuis la v0.4

## Changements visibles

- Le service démarre toujours avec `npm start` et écoute par défaut sur le port 4317. Le superviseur lance l’API NestJS sur Fastify et un worker dans des processus séparés.
- Vue 3 et Vite construisent l’interface et le tableau des missions. L’aperçu autonome reprend les mêmes composants avec un jeu de démonstration local. Les liens directs existants restent utilisables.
- Le tableau affiche les missions du projet sélectionné. Une PR ouverte en cours de travail ne signifie pas que la mission est terminée. Les décisions interprojets restent accessibles.
- SQLite reste local. Drizzle décrit le schéma et construit les lectures principales. Les écritures différentielles, les recherches FTS5 disponibles et les transactions de réservation utilisent la connexion native de Node.

## Chemins après compilation

La commande `npm run build` compile le code TypeScript dans `dist/` et construit le client dans `apps/web/dist/`. Pour un lancement manuel après compilation, utilise `node dist/apps/worker/server.js`. Si un outil externe lance le serveur MCP en stdio, remplace son ancien chemin par le chemin absolu de `dist/apps/mcp/main.js`. L’aperçu autonome se trouve dans `dist/Local-AI-Team-apercu.html` après `npm run preview`.

## Installer la mise à jour

1. Note la révision ou l’image utilisée, les volumes, la configuration et le chemin de données. Suspends les planifications et attends la fin des publications en cours. Arrête le service.
2. Sauvegarde le dossier de données complet hors du dépôt. Conserve notamment la base de l’assistant, les fichiers annexes, les révisions Git et les vidéos. Conserve aussi les dépôts de travail et les identifiants des CLI.
3. Depuis la nouvelle révision, utilise Node 22.13 ou supérieur et lance `npm ci`. Avant le premier démarrage, crée une copie SQLite supplémentaire dans un dossier neuf. Adapte le chemin si ta base s’appelle encore `atelier.sqlite`.

   ```sh
   npm run db:snapshot -- .data/local-ai-team.sqlite ../sauvegarde-avant-migration
   ```

4. Lance `npm start` avec le même répertoire et les mêmes variables. Le worker applique les migrations versionnées dans une transaction. Une version inconnue bloque le démarrage. Aucun export JSON manuel n’est nécessaire.
5. Ouvre un projet existant, vérifie ses missions, ses notes et ses agents. Après authentification, `GET /api/worker` doit indiquer `online: true`. Vérifie les actions externes en attente avant de réactiver les planifications.

### Docker et Coolify

Conserve une seule réplique par volume local. Monte les données sur `/data`, les dépôts sur `/repos` et les profils des CLI sur `/home/node`. Arrête le conteneur précédent avant de démarrer le nouveau. Garde HTTPS devant le mode serveur. L’installation vidéo peut prolonger le premier démarrage.

Le contrôle Docker appelle `/api/session`. L’état du worker est protégé par l’authentification. La commande `npm run verify:docker` construit une image locale, crée un volume temporaire, ouvre une session et vérifie la persistance d’un projet après redémarrage. Elle démarre le serveur sans télécharger le moteur vidéo.

### Retour arrière

Arrête l’ensemble du service. Conserve séparément le dossier après migration pour examiner les nouvelles écritures. Restaure l’ancienne révision ou image et la sauvegarde complète dans un répertoire vide. Ne mélange pas la base restaurée avec des journaux WAL ou SHM plus récents. Rétablis le chemin de données et les dépendances de cette révision. Les écritures postérieures à la sauvegarde restent dans la copie mise à part. Vérifie les PR, revues et branches distantes avant toute relance.

## Fonctionnement

L’API contrôle les sessions et transmet les commandes au worker par IPC. Le worker est le seul processus du service à écrire l’état applicatif. Il confirme l’enregistrement avant de notifier le navigateur via SSE. Le mot de passe et le jeton du service restent hors de l’environnement du worker.

Le superviseur redémarre indépendamment un processus interrompu après son démarrage. Une erreur au démarrage arrête le service. Un redémarrage de l’API invalide les sessions en mémoire. Un redémarrage du worker peut interrompre les demandes en cours. Relis leur état avant de renouveler une publication.

Les réservations SQLite identifient la collection, la mission, le propriétaire, la tentative et son échéance. Le worker les renouvelle toutes les cinq secondes pour une durée de trente secondes. Une tentative remplacée ne peut plus enregistrer ses résultats. Aucun bail local ne peut annuler une action déjà acceptée par GitHub.

XState enchaîne préparation, développement, tests, revue et publication. Les traitements de démonstration et de revue de PR suivent des parcours distincts. Les étapes enregistrées servent à reconstruire le contexte Git après interruption. Les services métier traitent les quotas, les décisions humaines et la confirmation des effets externes.

Les corrections de développement sont limitées par le réglage du projet et le plafond de cinq par série. Zéro impose une décision dès la première demande de correction. La reprise manuelle ouvre une nouvelle série. Le suivi des revues distantes applique aussi les règles de `packages/development/review-loop.ts`.

### Contrats et compatibilité

Le navigateur appelle `/api/v1/workspace`, `/api/v1/missions`, `/api/task` et `/api/memory`. Les routes MCP sont conservées. `/api/state` est un alias Nest pour les clients existants. La sélection du projet réduit les données transférées. Elle ne constitue pas un contrôle d’accès multi-utilisateur.

## Ajouter un fournisseur ou un agent

1. Ajoute le fournisseur au registre `providers` dans `packages/agents/runner.ts`. Déclare la prise en charge du schéma et une fonction asynchrone `invoke` qui reçoit l’agent, le prompt, la fonction de mesure, le schéma éventuel, le répertoire de travail et le contexte de conversation. Retourne le texte ou lève une erreur. Remonte les jetons connus via `measure`. Laisse `runPrompt` enregistrer l’usage.
2. Pour une CLI, fixe la commande et les arguments autorisés. Définis le répertoire, limite la durée et les sorties, puis nettoie les ressources. Pour HTTP, fixe le serveur autorisé, le délai et la politique de redirection.
3. Déclare le moteur dans le type Agent, la validation côté serveur et le sélecteur. Pour un rôle, précise les instructions et les compétences dans le catalogue. Configure les dépôts, les modules et les outils nécessaires. Vérifie les autorisations de publication et de fusion côté service.
4. Teste les réponses valides, vides et invalides, les délais, les quotas et l’absence de secrets dans les sous-processus. Utilise des doubles locaux pour les effets externes.

## Mesures reproductibles

`npm run benchmark` crée dix projets et mille missions dans une base temporaire, mesure cent réservations et interroge Nest en mémoire sans démarrer d’agent. Exemple local sous Node 24.16.0 le 22 décembre 2026.

| Mesure | Résultat |
| --- | ---: |
| Initialisation du runtime embarqué avec Nest | 224 ms |
| Mémoire résidente après les lectures | 279 Mio |
| État global | 220 609 octets |
| Travaux d’un projet | 28 481 octets |
| Tableau des missions d’un projet | 13 532 octets |
| Réservation SQLite médiane | 343 µs |
| Réservation SQLite au 95e centile | 564 µs |

Les tailles sont mesurées avant compression. La réservation exclut l’attente de disponibilité d’un agent. La mémoire et le démarrage concernent le processus de mesure embarqué. En production, il faut compter aussi le superviseur et les processus séparés.
