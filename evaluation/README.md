# Mesure : l’équipe face à un agent seul

Quatre petites tâches sur un dépôt fictif (`project/`), faites selon trois modes, avec la même demande et le même modèle : Claude Code seul (`solo`), une mission directe (`direct`) et l’équipe avec revue (`team`). Des tests cachés (`cases/*/hidden.test.js`), écrits avant et jamais montrés aux agents, jugent le résultat. `memory.json` contient les règles du projet : Claude Code seul ne les reçoit pas.

```bash
npm run build
node evaluation/run.mjs --yes --out /tmp/mesure --max-calls 50
```

Cette commande **consomme des appels réels** et demande Docker avec l’image `node:22-alpine`. `--max-calls` limite les appels de l’application, missions directes et équipe comprises ; l’agent seul fait une session par tâche. Tout s’arrête si une limite de quota apparaît. `--case 1-bug` choisit une tâche, et `--side direct` un mode.

Le juge est testé sans appel dans `tests/unit/evaluation.test.mjs` : pour chaque tâche, il accepte la variante `good/` et refuse la variante `wrong/`, plausible mais fausse.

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
