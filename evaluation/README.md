# Mesure : l’équipe face à un agent seul

Des tâches sur un dépôt fictif (`project/`), faites selon trois modes, avec la même demande et le même modèle : Claude Code seul (`solo`), une mission directe (`direct`) et l’équipe avec revue (`team`). Des tests cachés (`cases/*/hidden.test.js`), écrits avant et jamais montrés aux agents, jugent le résultat. `memory.json` contient les règles du projet : Claude Code seul ne les reçoit pas.

```bash
npm run build
node evaluation/run.mjs --yes --out /tmp/mesure --max-calls 50
```

Cette commande **consomme des appels réels** et demande Docker avec l’image `node:22-alpine`. `--max-calls` limite les appels de l’application, missions directes et équipe comprises ; l’agent seul fait une session par tâche. Tout s’arrête si une limite de quota apparaît. `--case 1-bug` choisit une tâche, et `--side direct` un mode.

Le juge est testé sans appel dans `tests/unit/evaluation.test.mjs` : pour chaque tâche, il accepte la variante `good/` et refuse la variante `wrong/`, plausible mais fausse.

Les tâches 5 et 6 sont plus exigeantes : plusieurs règles se croisent, et une réponse plausible en oublie facilement une. Elles servent à voir si la revue relève ce que le développeur a manqué. Le troisième essai porte sur elles, les deux premiers sur les quatre autres.

```bash
node evaluation/run.mjs --yes --out /tmp/mesure --max-calls 40 --case 5-return --case 6-import
```

## Premier essai, 30 décembre 2026

Claude Code 2.1.358, `claude-sonnet-5-5`, un seul essai par tâche. Le mode direct n’existait pas encore, et chaque étape de l’équipe renvoyait tout le contexte.

| Tâche | Agent seul | Équipe |
| --- | --- | --- |
| Corriger un bug | Réussi, 8 s | Réussi, 26 s, 7 appels |
| Ajouter une route | Réussi, 17 s | Réussi, 62 s, 18 appels |
| Réorganiser sans changer le comportement | Réussi, 12 s | **Échec**, 35 s, 10 appels |
| Export CSV soumis à deux règles du projet | Export correct, **règles non suivies**, 13 s | Réussi, règles suivies, 32 s, 7 appels |

| Tokens, quatre tâches | Agent seul | Équipe |
| --- | --- | --- |
| Entrée | 160 942 | 246 634 |
| dont lus dans le cache | 137 774 | 51 770 |
| Entrée hors cache | 23 168 | 194 864 |
| Sortie | 6 979 | 11 818 |

- L’échec de l’équipe vient de l’application : une réponse au JSON mal formé a arrêté la mission et perdu les modifications en cours.
- L’agent seul ne connaissait pas les règles du CSV. Avec un fichier `CLAUDE.md` qui les contient, il les aurait peut-être suivies : ce cas n’est pas mesuré.
- Le tech lead n’a demandé aucune correction : cet essai ne montre pas ce que la revue apporte.
- Quatre petites tâches faites une fois donnent une tendance, pas une preuve.

## Deuxième essai, 30 décembre 2026

Mêmes tâches, même version de Claude Code et même modèle, un seul essai par tâche, après l’ajout du mode direct et de la conversation unique. L’agent seul n’a pas été relancé : ses chiffres sont ceux du premier essai.

| Tâche | Agent seul (1er essai) | Direct | Équipe |
| --- | --- | --- | --- |
| Corriger un bug | Réussi, 8 s | Réussi, 10 s | Réussi, 24 s |
| Ajouter une route | Réussi, 17 s | Réussi, 13 s | Réussi, 36 s |
| Réorganiser sans changer le comportement | Réussi, 12 s | Réussi, 13 s | Réussi, 37 s |
| Export CSV soumis à deux règles du projet | Export correct, **règles non suivies**, 13 s | Réussi, règles suivies, 13 s | Réussi, règles suivies, 27 s |

| Quatre tâches | Agent seul (1er essai) | Direct | Équipe, 1er essai | Équipe, 2e essai |
| --- | --- | --- | --- | --- |
| Appels | 4 | 4 | 42 | 34 |
| Entrée hors cache (tokens) | 23 168 | 19 997 | 194 864 | 52 866 |
| Entrée lue dans le cache (tokens) | 137 774 | 98 801 | 51 770 | 159 025 |
| Sortie (tokens) | 6 979 | 4 771 | 11 818 | 10 196 |
| Coût indiqué par Claude Code | 0,18 $ | 0,11 $ | non relevé | 0,25 $ |

- Le mode direct a suivi les règles du projet pour une consommation proche de celle de l’agent seul. La comparaison n’est pas stricte : l’agent seul lance lui-même les tests, alors que l’application les lance pour le mode direct.
- L’entrée hors cache de l’équipe a baissé de 73 %. Son premier essai s’était pourtant arrêté avant la fin sur une tâche.
- Tests ajoutés par les agents : l’agent seul en a écrit pour deux tâches sur quatre, l’équipe pour une, le mode direct pour aucune. Les tests cachés passent, mais le projet n’en garde pas de trace. Dans ces deux essais, les agents de l’application n’avaient pas les compétences de leur rôle, dont **Tests et cas limites** : l’équipe préparée par défaut ne les recevait pas. C’est corrigé depuis, et pas encore remesuré.
- La revue n’a encore demandé aucune correction : son apport n’est toujours pas démontré. Il faudrait des tâches plus difficiles.
- Un essai par tâche reste une tendance, pas une preuve.

## Troisième essai, 30 décembre 2026

Tâches 5 et 6 seulement, Claude Code 2.1.358, un seul essai par tâche. Les agents de l’application ont maintenant les compétences de leur rôle. L’alias `sonnet` désignait `claude-sonnet-5-6` pour l’agent seul, et non plus `claude-sonnet-5-5` : ces chiffres ne se comparent pas à ceux des essais précédents.

| Tâche | Agent seul | Direct | Équipe |
| --- | --- | --- | --- |
| Retour partiel d’une commande | Réussi, 39 s | Réussi, 35 s | Réussi, 64 s |
| Import CSV de clients | Réussi, 44 s | Réussi, 40 s | Réussi, 69 s |

| Deux tâches | Agent seul | Direct | Équipe |
| --- | --- | --- | --- |
| Appels | 2 | 2 | 24 |
| Entrée hors cache (tokens) | 28 047 | 25 132 | 55 316 |
| Entrée lue dans le cache (tokens) | 126 141 | 65 711 | 164 398 |
| Sortie (tokens) | 14 152 | 11 947 | 16 212 |
| Coût indiqué par Claude Code | 0,27 $ | 0,19 $ | 0,32 $ |
| Tests ajoutés | 6 | 8 | 9 |

- Le premier jet était déjà correct partout, selon les tests cachés. La revue n’avait donc aucun défaut connu à trouver : cet essai ne dit pas si elle en attraperait un.
- Elle n’a demandé aucune correction. Sur l’import, elle a signalé un risque réel non couvert par les tests : Excel peut retirer le zéro initial d’un numéro de téléphone.
- L’équipe a coûté 1,7 fois le mode direct, pour le même verdict.
- Le mode direct a écrit des tests pour les deux tâches, contre aucune au deuxième essai. Les compétences ont pu y contribuer, mais les tâches et le modèle ont changé aussi.
- Pour juger la revue, il faudrait lui soumettre des changements qui contiennent un défaut connu, comme les variantes `wrong/`.
