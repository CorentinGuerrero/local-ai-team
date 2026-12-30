# Mémoire du projet

[Documentation](README.md)

Local AI Team sélectionne les extraits de notes, les leçons validées et les entrées du journal selon le brief, les dépôts et les chemins de fichiers connus. Les leçons liées à un chemin exact passent en premier, suivies de celles liées à un fichier du même dossier, sauf à la racine du dépôt. Le classement textuel et sémantique départage les leçons de même priorité. Le mode natif reçoit aussi un index des leçons par chemin, dès son premier passage. Cet index commence par les leçons sélectionnées et contient au plus quatre chemins par leçon, 40 associations et 8 000 caractères. L’index complet est fourni dans un fichier temporaire de la copie Git, que l’agent peut consulter et qui n’entre pas dans le diff. MCP transmet le contenu sélectionné, y compris les détails du journal. Les revues humaines, les fermetures de PR sans fusion et les échecs de vérification après fusion alimentent aussi ce journal. Le classement textuel utilise SQLite FTS5 quand il est disponible et une recherche par mots sur les autres builds de Node.

Au démarrage, définis `LOCAL_AI_TEAM_EMBED_MODEL` (par exemple `nomic-embed-text`) pour combiner le classement par mots avec la similarité sémantique au brief. Ollama doit servir ce modèle sur `127.0.0.1:11434`. Les embeddings des documents sont calculés par lots et mis en cache dans SQLite par projet, type, contenu et modèle. Chaque lot terminé est réutilisable dès la recherche suivante. Si aucun lot n’aboutit dans le délai, la recherche suivante en envoie de plus petits. Sans cette variable, ou si Ollama échoue ou dépasse cinq secondes, la recherche conserve les priorités par chemin et le classement par mots.

- **Contexte du projet** : dans **Mémoire → Contexte du projet** ou les réglages du projet, donne un site, un dépôt et tes explications. L’agent choisi les analyse et rédige une fiche. Après ta relecture, elle ouvre les notes partagées. Une nouvelle analyse remplace cette fiche sans toucher au reste. Le site sert aussi à la charte automatique.
- **Notes partagées** : contexte, architecture, glossaire. Tu les rédiges dans **Mémoire**. Les agents en reçoivent les 16 000 premiers caractères.
- **Leçons** : conventions, pièges et décisions durables. Les agents en proposent à la fin de leurs analyses, développements et revues. Tu peux valider, ajouter ou retirer des leçons. Les agents reçoivent jusqu’à 40 leçons validées.
- **Journal de l’équipe** : analyses rendues, propositions retenues ou écartées, missions, revues, issues, PR publiées et merges. Les agents reçoivent jusqu’à 25 événements récents. Les décisions sur les leçons restent consultables dans le journal. L’archive Markdown est conservée dans `.data/<projet>-journal.md`.

Chaque analyse, discussion, objectif et mission affiche **Mémoire transmise** : les leçons, sections de notes et entrées du journal reçues par les agents, marquées **Pertinent** quand elles sont retenues par correspondance de mots ou par proximité sémantique, ou **Récent** quand elles complètent le contexte. Une leçon qui s’est propagée à tort se repère ainsi dans les missions qui l’ont reçue.

Une fois la mission relue, **Ce que la mémoire a apporté** distingue ce qui a servi de ce qui a seulement été transmis. Le tech lead cite les leçons que le changement met en jeu :

- **Appliquée** : le changement suit la leçon ;
- **Oubli relevé** : il va contre elle ;
- **Oubli corrigé** : une première version allait contre elle, et une correction a suivi.

C’est l’avis du relecteur, pas une preuve que l’agent se serait trompé sans la leçon. Aucun appel n’est ajouté : la revue répond à une question de plus, et seulement si elle a reçu des leçons. **Mémoire** additionne ces résultats par leçon.

Quand une mission touche un fichier, les agents reçoivent aussi les remarques faites en revue sur ce fichier par des missions précédentes. Au premier passage du développeur, quand les fichiers ne sont pas encore connus, les remarques dont le chemin ou le texte ressemble au brief sont proposées. « Transmis parce que… » indique le fichier concerné et la mission d’origine. Ces remarques prennent au plus un quart de la place réservée aux leçons. Une remarque déjà couverte par une leçon active ou écartée n’est pas transmise, ni celles d’une mission confidentielle.

Dans **Mémoire**, chaque leçon validée affiche ses transmissions, les fusions au premier passage et les missions où la revue a demandé des corrections. Une mission compte une fois par leçon, comme **Pertinent** si au moins un passage la marque ainsi, sinon comme **Récent**. Ces chiffres décrivent une corrélation à partir de l’historique disponible. Les missions confidentielles sont exclues du bilan et de la détection des remarques récurrentes.

Quand des remarques de revue formulées de façon similaire apparaissent dans au moins trois missions distinctes du projet, **Mémoire** propose une leçon à valider avec les liens vers les missions. Les mots de liaison et les terminaisons sont ignorés, et une consigne négative n’est jamais rapprochée de son contraire. La leçon est rattachée au dépôt quand toutes les missions le partagent. Les quasi-doublons sont signalés par similarité de vocabulaire. Choisis la leçon à conserver et confirme la fusion. La fusion conserve la portée globale si l’une des leçons est globale et reporte les contradictions sur la leçon conservée. Tu peux aussi confirmer qu’une leçon en remplace ou en contredit une autre. Les leçons fusionnées ou remplacées restent consultables dans l’historique et sortent des transmissions. **Rétablir** les remet à valider.

En validant le plan d’un objectif qui requiert une décision, tu peux conserver la réponse dans la mémoire. Renseigne son auteur, sa raison et les alternatives écartées dans **Fiche de décision**. La raison et les alternatives sont limitées à 1 200 caractères chacune. Sa date est enregistrée à la validation. La fiche est consultable dans **Mémoire** et accompagne la décision quand les agents la reçoivent, avec les 500 premiers caractères de la raison et des alternatives.

Une leçon est rattachée aux fichiers qu’elle cite, ou à ceux modifiés par la mission qui l’a proposée. Chaque heure, Local AI Team compare ces fichiers à l’historique des clones locaux. Après trois commits sur ces fichiers depuis sa validation, ou si tous ont disparu, la leçon passe dans **Leçons à revalider** et le journal le signale. Les agents la reçoivent alors avec l’avertissement « À revalider ». **Toujours valable** la confirme et repart de ce jour, **Retirer** l’écarte.

### Partager la mémoire

Dans **Mémoire › Partager la mémoire**, **Exporter** télécharge les notes et les leçons retenues en Markdown. Versionne ce fichier dans `.local-ai-team/memoire.md` d’un dépôt du projet. Sur une autre installation, **Importer depuis un dépôt** lit ce fichier au dernier commit : les leçons inconnues arrivent à valider, et les notes ne remplacent que des notes vides. Si tes notes diffèrent, elles restent inchangées. Le partage conserve le texte des décisions jusqu’à 1 200 caractères. Les détails de la fiche restent dans le projet qui l’a enregistrée.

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

Pour un service en [mode serveur](installation.md#déployer-sur-un-serveur), définis dans la configuration MCP `LOCAL_AI_TEAM_URL` (par exemple `https://equipe.example.com`) et `LOCAL_AI_TEAM_TOKEN`, avec la même valeur que sur le serveur. HTTPS est exigé pour envoyer le jeton à une adresse distante. Les chemins des dépôts sont ceux du serveur : précise le paramètre `project` si le dossier courant n’y correspond pas.
