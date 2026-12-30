# Local AI Team

**Une équipe d’agents IA de développement qui tourne sur ta machine et se souvient de ton projet.**

[English](README.md) · [Site](https://corentinguerrero.github.io/local-ai-team/) · [Documentation](docs/README.md) · [Licence MIT](LICENSE)

Tu décris un changement. Un agent écrit le code, tes tests tournent et tu lis le diff. Pour un changement sensible, toute une équipe intervient : un agent prépare le plan, un autre développe, un agent différent relit. Ce que l’équipe apprend sur ton code sert aux missions suivantes.

L’outil utilise les moteurs que tu as déjà : **Claude Code, Codex, GitHub Copilot** ou des modèles locaux avec **Ollama**.

![Accueil : ce qui a changé depuis la dernière visite et ce qui attend une décision](docs/images/home.png)

## Pourquoi l’utiliser

- **Un vrai déroulé, pas une longue discussion.** Plan, développement, tests, revue et corrections sont des étapes séparées. Après un redémarrage, une mission reprend à son étape.
- **Une mémoire que tu contrôles.** Les agents proposent des leçons sur ton projet, tu les retiens ou tu les écartes. Les plus utiles accompagnent chaque mission. La revue dit ensuite lesquelles le changement a appliquées ou oubliées.
- **Une seule mémoire pour tous les moteurs.** Les sessions Claude Code et Codex que tu lances toi-même peuvent lire la même mémoire avec MCP.
- **L’effort adapté au changement.** Un seul agent développe par défaut. Choisis toute l’équipe quand un plan et une revue valent leur coût.
- **Des contrôles sans token.** Avant toute publication, les lignes ajoutées sont fouillées à la recherche de clés et de mots de passe. Les paquets ajoutés doivent exister et n’avoir aucune faille grave connue. Un contrôle qui n’aboutit pas ne compte jamais comme un succès.
- **Tu gardes le dernier mot.** Par défaut, rien n’est publié sans ton accord. Sur GitHub, tu peux autoriser les PR en brouillon, ou la fusion une fois tes contrôles réussis.
- **Local d’abord.** Le service, sa base et la mémoire restent sur ta machine. Les demandes et les extraits de code partent vers le moteur choisi, et le nom des paquets ajoutés vers les registres publics et [OSV.dev](https://osv.dev), ce que tu peux couper. Avec Ollama, le modèle aussi tourne en local.

| Une mission, de la demande au diff | La mémoire du projet |
| --- | --- |
| ![Page d’une mission avec ses étapes, ses tests, sa revue et son diff](docs/images/mission.png) | ![Page Mémoire avec les leçons à valider et les leçons retenues](docs/images/memory.png) |

Les captures utilisent des données fictives.

## Installer

Il te faut [Node.js](https://nodejs.org) 22.13 ou plus récent, Git et au moins un moteur installé et connecté. Docker ou Podman est conseillé pour lancer les tests sans accès au réseau. [GitHub CLI](https://cli.github.com) est nécessaire pour les issues et les PR.

```sh
git clone https://github.com/CorentinGuerrero/local-ai-team.git
cd local-ai-team
npm ci
npm run doctor   # vérifie les outils de cette machine
npm start
```

Ouvre <http://127.0.0.1:4317>. Si le port est pris, lance `PORT=4400 npm start` et ouvre ce port à la place.

La commande `doctor` passe en revue tous les moteurs possibles. Un seul suffit.

## Ta première mission

Essaie sur un petit dépôt d’exercice avant d’utiliser le tien :

1. Lance `npm run exercise`. La commande crée un dépôt temporaire avec un test en échec et affiche son chemin.
2. Dans l’application, ferme la fenêtre d’accueil avec **Passer**. Clique sur **Créer mon projet**, garde **Dossier Git existant** et colle le chemin.
3. Clique sur **Préparer le projet** et choisis ton moteur. La commande de test est déjà détectée. Prends **Sur cette machine** si tu n’as ni Docker ni Podman. Un court message vérifie le moteur.
4. Dans **Que veux-tu faire ?**, écris : `Afficher « Jour de repos » quand le planning est vide`.
5. Quand la mission est prête, lis le diff et clique sur **Intégrer dans le dépôt**.

Pour voir toute l’équipe au travail, choisis **Avec l’équipe : plan et revue** à côté du champ. Elle fait plus d’appels à ton moteur : plan, développement, revue et corrections éventuelles. Tous les appels comptent dans ton abonnement ou ta consommation d’API. Tu peux fixer un plafond quotidien par projet.

## Bon à savoir

- **Projet jeune.** Il est développé publiquement et change souvent. Lis les [notes de version](CHANGELOG.md) et sauvegarde tes données avant une mise à jour.
- **Un seul utilisateur par installation.** Il n’y a ni comptes séparés ni rôles.
- **L’isolation dépend des réglages.** Les tests tournent dans un conteneur sans réseau, ou directement sur ta machine si tu le choisis. Lis les [notes de sécurité](SECURITY.md) avant d’ouvrir le service sur un réseau.
- **Priorité au développement et à la mémoire.** Les modules Communication et Assistant (publications, vidéos, mails et agenda) restent disponibles, mais ne sont pas la priorité actuelle.

## Documentation

[Installer et déployer](docs/installation.md) · [Utiliser](docs/utilisation.md) · [Développement et autonomie](docs/workflow.md) · [Mémoire](docs/memoire.md) · [Architecture](docs/architecture.md) · [Autres modules](docs/modules.md)

## Contribuer

Lance `npm run dev` pour travailler sur le projet avec rechargement automatique et des données séparées. Lis le [guide de contribution](CONTRIBUTING.md) et signale les vulnérabilités [en privé](SECURITY.md).
