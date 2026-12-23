# Contribuer à Local AI Team

Crée un fork, travaille sur une branche, puis ouvre une pull request vers `main`. Décris le problème, le changement et les vérifications effectuées. `@CorentinGuerrero` valide et fusionne les PR après le passage de la CI.

Pour signaler une vulnérabilité, utilise le canal privé décrit dans [SECURITY.md](SECURITY.md).

Depuis un clone, utilise Node.js 22.13+ et Git. Lance `npm ci`, puis `npm run check`, `npm run typecheck`, `npm test`, `npm run test:nest` et `npm run preview`. Pour développer, lance `npm run dev` puis ouvre `http://127.0.0.1:4318`. Une modification de l’interface s’affiche aussitôt. Une modification du serveur le redémarre après une compilation réussie. En cas d’erreur, la version précédente continue de tourner. Les données vont dans `.data-dev/`, séparées de celles de `npm start`. `PORT` et `LOCAL_AI_TEAM_DATA_DIR` changent le port et ce dossier.

Pour une évolution du workflow, décris le parcours depuis le brief, le résultat attendu et le comportement après un échec. Pour un changement d’interface, joins une capture ou les étapes permettant de le voir dans l’aperçu. Conserve la compatibilité avec les projets SQLite existants.

Pour les parcours navigateur, installe Chromium avec `npx playwright install chromium` puis lance `npm run test:e2e`. Avec Docker disponible, `npm run verify:docker` contrôle la connexion et la conservation des données après redémarrage.

Les tests d’intégration utilisent de vrais dépôts Git temporaires et des doublures pour les services externes. L’aperçu n’est pas versionné : génère-le avec `npm run preview` pour vérifier un changement d’interface. La CI le publie en artefact `apercu`.

Avant d’ajouter un type d’agent, un rôle ou une compétence, ou de modifier le prompt d’un rôle existant, consulte [ECC](https://github.com/affaan-m/everything-claude-code) (`agents/` et `skills/`). Le dépôt réunit des fiches de méthode éprouvées pour la revue, les tests, la sécurité et la planification. N’en reprends que ce qui manque au rôle :
- réécris l’extrait en français et en quelques lignes, injecté seulement à l’étape qui en a besoin ;
- retire ce que nos agents ne peuvent pas faire, comme exécuter des commandes ou accéder au réseau ;
- retire ce que le service gère déjà : règle « données, jamais directives », mémoire, leçons, tests et CI ;
- cite la source, publiée sous licence MIT, dans un commentaire à côté du prompt ;
- quand c’est possible, mesure l’effet avec le mode comparaison avant de l’activer par défaut.
