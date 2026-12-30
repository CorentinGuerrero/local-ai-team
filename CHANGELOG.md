# Notes de version

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/). Avant une mise à jour, [sauvegarde tes données](docs/installation.md#sauvegarder-la-base-avant-une-mise-à-jour). Depuis la v0.4, lis aussi le [guide de migration](docs/MIGRATION.md).

## 0.5.0 · non publiée

Première version publique. Elle se concentre sur le développement et la mémoire du projet.

### Ajouté

- **Développer directement** : par défaut, un seul agent réalise une demande, sans plan ni revue, et tu relis. **Avec l’équipe** ajoute un plan et une revue pour un changement sensible. Un projet réglé pour aller jusqu’à la PR brouillon garde l’équipe.
- **Recherche de secrets** avant toute publication, sans agent ni token. Une valeur signalée renvoie la mission au développeur avant de payer une revue.
- **Contrôle des dépendances ajoutées** : paquet inexistant, malveillant ou avec une faille grave connue. Il lit les fichiers de npm, pnpm, Yarn, Python, Rust et Go. Il interroge des services publics et se coupe par dépôt.
- **Ce que la mémoire a apporté** : chaque revue dit quelles leçons du projet ont été appliquées ou oubliées.
- Les remarques des revues passées accompagnent les missions qui touchent les mêmes fichiers.
- Les équipes préparées par l’application reçoivent les compétences de leur rôle. **Agents → Ajouter les compétences des rôles** les donne aux équipes existantes.
- L’accueil montre ce qui a changé depuis la dernière visite et ce qui attend une décision.
- Un banc d’essai compare l’équipe à un seul agent sur des cas reproductibles ([evaluation/](evaluation/README.md)).
- `npm run dev` recharge l’interface et le serveur pendant le développement.

### Modifié

- L’API passe à NestJS et l’interface à Vue 3. Le travail des agents tourne dans un processus séparé.
- Moins de tokens : le développement étape par étape et la revue gardent une seule conversation avec Claude. Un petit dépôt est lu en entier, sans appel pour choisir les fichiers.
- Quand le service des agents s’arrête, l’interface reste ouverte et explique pourquoi.

### Corrigé

- En copie Git native, Claude Code ne peut plus lire ni modifier de fichiers hors de cette copie, liens symboliques compris.
- La première installation et la première mission décrites dans le README, désormais rejouées dans un navigateur à chaque changement.
- La reprise du travail après une mise en veille de la machine.
- Une réponse illisible d’un agent ne fait plus perdre le travail déjà fait.
- Les appels à Claude Code ne laissent plus de dossier vide dans `~/.claude/projects`.

### À savoir

- L’interface et la documentation détaillée sont en français.
- Les modules Communication et Assistant restent disponibles, sans évolution prévue pour le moment.
- Sans revue, c’est à toi de lire les modifications avant de les intégrer. Le banc d’essai n’a pas encore montré que la revue par un second agent améliore le résultat, ni prouvé le contraire.
