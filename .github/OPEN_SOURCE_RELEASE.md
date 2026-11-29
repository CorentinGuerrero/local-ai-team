# Préparer l’ouverture de Local AI Team

## Avant le changement de visibilité

- Vérifier toutes les branches, tous les tags et l’historique Git. Examiner aussi les descriptions et commentaires des issues et PR, les releases et les journaux et artefacts Actions. Mettre à l’abri les données privées. Révoquer tout secret ancien exposé et retirer ses traces avant publication.
- Décider si les adresses personnelles déjà présentes dans les métadonnées Git peuvent devenir publiques. Pour les futurs commits, activer la protection de l’adresse e-mail dans GitHub et configurer l’adresse GitHub `noreply` dans Git.
- Intégrer cette préparation dans `main` et vérifier qu’un passage récent de **Local AI Team CI / tests** est vert.
- Vérifier les collaborateurs, les invitations, les apps, les clés de déploiement en écriture et les identifiants des agents. Réserver le compte propriétaire à la validation. Pour les agents, utiliser une identité distincte sans rôle admin ni exception aux règles, et choisir le mode PR brouillon ou validation manuelle. Vérifier l’identité utilisée par `gh` et celle utilisée par Git pour pousser les branches. Un agent qui utilise les identifiants du propriétaire hérite de ses droits.
- Dans **Settings → General**, désactiver **Allow auto-merge** et conserver au moins **Allow squash merging**. Dans **Settings → Actions → General**, garder le jeton Actions en lecture seule, désactiver l’autorisation pour Actions de créer ou d’approuver des PR et exiger l’approbation des exécutions provenant de tous les contributeurs externes. Garder la CI des PR sur des runners hébergés par GitHub. Relire les changements de workflow avant d’autoriser leur exécution.

## Appliquer les règles GitHub

Sur le dépôt personnel `CorentinGuerrero/local-ai-team`, le rôle **Repository admin** désigne le propriétaire. Les fichiers de [rulesets/](rulesets/) peuvent être importés dans **Settings → Rules → Rulesets → New ruleset → Import a ruleset**. Via GitHub CLI, depuis la racine du dépôt, vérifier d’abord que ces règles n’existent pas déjà, puis créer celles qui manquent.

```sh
gh api repos/CorentinGuerrero/local-ai-team/rulesets --jq '.[] | [.name, .enforcement] | @tsv'
gh api --method POST repos/CorentinGuerrero/local-ai-team/rulesets --input .github/rulesets/main-integrity.json
gh api --method POST repos/CorentinGuerrero/local-ai-team/rulesets --input .github/rulesets/main-maintainer.json
gh api --method POST repos/CorentinGuerrero/local-ai-team/rulesets --input .github/rulesets/tags.json
```

| Règle | Effet |
| --- | --- |
| `main - integrite et CI obligatoires` | PR obligatoire, conversations résolues, job `tests` de GitHub Actions au vert sur une branche à jour, force-push et suppression bloqués. Aucun contournement configuré. |
| `main - validation du mainteneur` | Seul le propriétaire peut mettre à jour `main` via une PR. `CODEOWNERS` lui attribue la revue de tous les fichiers. Une modification du diff annule l’approbation. Pour ses propres PR, qu’il ne peut pas approuver, le propriétaire peut utiliser l’exception de revue via la PR. La règle de CI continue de s’appliquer. |
| `Tags - gestion par le mainteneur` | Seul le propriétaire peut créer, mettre à jour ou supprimer un tag. |

Vérifier les règles actives sur `main` avec `gh api repos/CorentinGuerrero/local-ai-team/rules/branches/main`. Tester sur une PR jetable que la CI est exigée, que l’identité de l’agent ne peut pas fusionner et que le propriétaire retrouve le bouton de fusion après revue et CI. Si le dépôt passe un jour sous une organisation, réviser la liste de contournement avant le transfert.

GitHub Free applique les rulesets aux dépôts publics. Si le plan actuel empêche de les appliquer en privé, préparer les imports avant la bascule et les activer immédiatement après. Pour vérifier les protections avant toute exposition, il faut un plan prenant en charge les rulesets sur les dépôts privés.

## À l’ouverture

Activer le signalement privé des vulnérabilités et la protection contre l’envoi de secrets si elle est disponible. Vérifier que le formulaire [Report a vulnerability](https://github.com/CorentinGuerrero/local-ai-team/security/advisories/new) est disponible et que les règles apparaissent comme actives dans GitHub.
