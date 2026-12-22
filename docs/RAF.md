# Local AI Team — suivi de la migration

État du dépôt local au 22 décembre 2026. Le [guide de migration](MIGRATION.md) décrit la mise à jour, les sauvegardes, le retour arrière, les fournisseurs de modèles et les mesures de performance.

## Implémentation

- [x] Workspaces npm et verrouillage unique à la racine.
- [x] API NestJS sur Fastify. Contrôleurs de session, projets, missions, mémoire, actions, événements et téléchargements. Contrats Zod partagés.
- [x] SQLite et Drizzle dans `packages/database/`. Migrations versionnées, reprise des installations existantes, sauvegarde vérifiée et conservation des écritures différentielles.
- [x] Worker séparé, seul propriétaire des écritures. Réservations transactionnelles, échéance, renouvellement et refus des écritures tardives.
- [x] Cycle des missions et décisions de correction avec XState. Les services métier gardent la gestion des quotas, des reprises et des effets GitHub.
- [x] Supervision indépendante de l’API et du worker. État disponible sur `GET /api/worker`.
- [x] Interface Vue 3 et Vite. Navigation, session, listes, mémoire, décisions, communication, tableau et chargement des détails. Les formulaires, certaines vues détaillées et les exports réutilisent des fonctions JavaScript dans le client Vue.
- [x] Lectures par projet pour les écrans détaillés. Vue globale pour l’accueil et les décisions. L’alias Nest `/api/state` conserve le contrat des clients précédents.
- [x] Suppression de l’ancien serveur HTTP, des scripts web servis séparément, de la seconde navigation, des écrans en double et d’Idiomorph. Les tests de composants utilisent le moteur de rendu Vue.
- [x] Même compilation Vite pour le client et l’aperçu autonome, avec un transport de démonstration distinct.
- [x] Interface commune des fournisseurs et benchmark local reproductible.

## Contrôles effectués

- [x] Installation propre sous Node 24.16.0 avec `npm ci`, compilation, syntaxe, vérification des types et génération de l’aperçu.
- [x] 239 tests généraux et 2 tests Nest réussis sans test ignoré sur cette installation et sous Node 22.22.3 dans le projet.
- [x] Sept interruptions de missions simulées à des étapes différentes. Tests des corrections, des quotas, de la CI et des validations de fusion avec des doubles GitHub.
- [x] Arrêt brutal puis redémarrage indépendant de chaque processus avec un projet persistant. Test HTTP de connexion, session et déconnexion en mode serveur.
- [x] Test dans le navigateur intégré sur données temporaires. Tableau, ouverture de mission, navigation à 390 px, enregistrement et rechargement d’une note, changement de projet.
- [x] Vérification de l’aperçu autonome dans un DOM simulé et mesure des réponses sur mille missions de démonstration.

## Vérifications de livraison restantes

- [ ] Confirmer le résultat du workflow GitHub Actions sur Node 22.13.0 exact. La révision locale n’a pas été publiée.
- [ ] Exécuter `npm run test:e2e` dans un environnement autorisant Chromium. macOS refuse la création du port Mach de Chromium dans la session locale. Le test Playwright est intégré à la CI.
- [ ] Exécuter `npm run verify:docker` avec accès au moteur Docker. Le test automatise le contrôle de santé, la connexion et la persistance du volume. Vérifier séparément le premier téléchargement du moteur vidéo sur la cible de déploiement.
- [ ] Valider sur un dépôt GitHub de test autorisé le parcours complet depuis une issue, avec demande de modification, correction, CI, fusion et cas de validation humaine obligatoire. Les tests locaux n’ont effectué aucune publication distante.
