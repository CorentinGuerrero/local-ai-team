# Contribuer à Local AI Team

Crée un fork, travaille sur une branche, puis ouvre une pull request vers `main`. Décris le problème, le changement et les vérifications effectuées. `@CorentinGuerrero` valide et fusionne les PR après le passage de la CI.

Pour signaler une vulnérabilité, utilise le canal privé décrit dans [SECURITY.md](SECURITY.md).

Depuis un clone, utilise Node.js 22.13+ et Git. Lance `npm ci`, puis `npm run check`, `npm run typecheck`, `npm test` et `npm run preview`. Le service de développement démarre avec `npm start`. Pour essayer une évolution dans une base distincte, définis `LOCAL_AI_TEAM_DATA_DIR` au lancement.

Pour une évolution du workflow, décris le parcours depuis le brief, le résultat attendu et le comportement après un échec. Pour un changement d’interface, joins une capture ou les étapes permettant de le voir dans l’aperçu. Conserve la compatibilité avec les projets SQLite existants.

Les tests d’intégration utilisent de vrais dépôts Git temporaires et des doublures pour les services externes. L’aperçu n’est pas versionné : génère-le avec `npm run preview` pour vérifier un changement d’interface. La CI le publie en artefact `apercu`.
