# Développement et autonomie

[Documentation](README.md)

## Workflow de développement

1. Dans **Travaux**, lance une mission multi-dépôts (**Mission sans plan**) ou indique le numéro d’une issue d’un dépôt associé. Une mission depuis une issue récupère la branche GitHub par défaut dans une copie dédiée.
2. Avant le développement, Local AI Team vérifie la branche distante suivie, ou la branche du même nom sur `origin`. Si le clone est en retard, l’agent utilise le dernier commit distant dans une copie temporaire. Si des commits locaux restent à intégrer au distant, la mission attend une synchronisation. Les tests et la revue portent sur le commit proposé dans une copie isolée.
3. Les corrections sont automatiques par défaut : après un échec de test ou une revue bloquante, le développeur reprend le travail, puis le tech lead le vérifie. Une correction et sa revue forment une boucle (« Boucle 3/5 »). La validation du tech lead arrête les corrections. Chaque mission affiche le total des allers-retours et les blocages nouveaux, persistants ou résolus. Après 5 boucles sans validation par défaut (limite réglable de 0 à 5 dans le workflow du projet), la mission se met en pause avec un résumé des corrections et des problèmes restants ; **Continuer** relance une série avec des consignes facultatives sur le travail existant. Tu peux arrêter la mission pendant les boucles. La publication reste soumise aux mêmes validations. Si le moteur de conteneurs est indisponible et que la revue est favorable, Local AI Team conserve le patch. **Relancer les tests** reprend alors la même révision.
4. En mode manuel, tu relis la proposition et confirmes la création des PR en brouillon. Tu peux aussi télécharger les patchs depuis la mission.

```mermaid
flowchart TD
    A["Mission de développement"] --> B["Révision Git isolée"]
    B --> C["Tests configurés et revue"]
    C -->|Contrôles validés| D["Proposition prête"]
    C -->|Correction nécessaire| E["Nouveau passage du développeur"]
    C -->|Moteur indisponible et revue favorable| F["Relancer les tests sur la même révision"]
```

### Développer directement, sans revue

C’est le choix par défaut de **Que veux-tu faire ?** et du formulaire d’une mission de code, sauf si le projet est réglé pour que l’équipe aille jusqu’à la PR brouillon. Un seul agent développe, sans plan du PM ni revue du tech lead. Il reçoit la mémoire du projet, et les tests configurés tournent comme d’habitude : un échec lui revient, dans la limite de corrections du projet.

La mission indique **Non relue par un agent**. Tu lis les modifications avant de les intégrer ou de publier la PR, ou tu choisis **Demander une revue** : le relecteur vérifie alors la même version, sans nouveau développement. Sans relecteur, la mission liste les leçons transmises, mais pas celles qui ont été appliquées.

Sur un seul dépôt, Codex et Claude Code travaillent en une session dans une copie Git, sauf si tu as choisi une autre **Façon de développer** pour l’agent. Si les tests du dépôt tournent sur ta machine et non en **Conteneur**, Claude Code avance outil par outil pour qu’ils soient bien lancés, avec plus d’appels. Une correction de sécurité confidentielle passe toujours par une revue, et le workflow GitHub automatique n’utilise pas ce mode.

### Comparer deux équipes

Sur une mission de code à un seul dépôt, prête à valider ou renvoyée en correction, choisis **Comparer avec une autre équipe** avant toute publication. Sélectionne un autre développeur et un autre relecteur ayant accès au dépôt. La jumelle reprend le brief et le commit de départ de la proposition d’origine, même si la branche a avancé. Elle attend la disponibilité de ses agents, puis passe par le développement, les tests et la revue.

Depuis chaque mission, le tableau compare le verdict de revue, les tests, le nombre de fichiers et de lignes modifiés, les appels aux agents et le temps d’exécution cumulé hors file d’attente. La comparaison suspend la publication automatique des deux variantes. Publie manuellement la variante retenue. La publication annule l’autre variante et consigne le choix dans le journal de l’équipe.

### Relire une PR existante

Colle le lien de la PR dans **Que veux-tu faire ?**, ou, dans **Travaux → Relire une PR**, sélectionne le dépôt puis une PR ouverte. Le formulaire affiche jusqu’à 100 PR récentes et signale les brouillons. La saisie du numéro reste possible si la liste est indisponible ou si la PR recherchée n’y figure pas. L’agent relit le diff du commit actuel et prépare un commentaire que tu peux publier après validation.

### Façon de développer

Dans **Agents › Options avancées**, **Façon de développer** vaut **Automatique** pour un nouvel agent : sur une mission à un seul dépôt, Codex travaille dans une copie Git, dont le bac à sable n’a pas de réseau. Les autres moteurs, et Codex sur une mission à plusieurs dépôts, avancent outil par outil. Le mode natif de Claude Code n’est choisi automatiquement que dans une mission directe. Un agent enregistré avant ce réglage garde son comportement, affiché dans le formulaire, jusqu’à ce que tu le changes.

### Développer dans une copie Git

Pour un agent Codex ou Claude Code, choisis **Copie Git native**, ou **Automatique** pour Codex. Ce mode s’applique aux missions à un seul dépôt ; les autres passent outil par outil. L’agent natif modifie une copie temporaire du commit de départ. Local AI Team extrait le diff de la copie et le soumet aux tests et à la revue habituels. Aucun push n’est effectué depuis cette copie.

Codex peut lancer des tests dans son bac à sable d’écriture, avec le réseau coupé. Claude Code s’exécute sur l’hôte avec les seuls outils Read, Edit, Write, Glob et Grep. Ses permissions limitent la lecture et l’écriture à la copie Git ; un chemin extérieur est refusé, même à travers un lien symbolique. C’est Claude Code qui applique cette limite, pas un bac à sable du système : l’isolation reste plus faible que celle de Codex. Claude Code ne dispose d’aucun shell, même pour lancer les tests. Configure le mode de test **Conteneur** du dépôt pour que Local AI Team vérifie ensuite le diff dans Docker ou Podman sans réseau. Réserve ce mode aux dépôts de confiance.

En mode natif Claude Code, les tests configurés en mode **Local** sont ignorés (`skipped`). Sur une PR ouverte par l’équipe, les Check Runs renseignés dans **Tests et CI** les remplacent alors (voir **Niveaux d’autonomie**). Une correction déclenchée depuis une PR GitHub existante échoue alors à l’étape des tests, car elle exige un résultat `passed`.

Le mode **Outil par outil** fonctionne avec Claude Code, Codex, Copilot ou Ollama. Le même moteur d’outils permet de rechercher des fichiers dans le commit sélectionné, de lire des extraits, de modifier du texte et de lancer les tests configurés sur une copie éphémère. Chaque retour est renvoyé au modèle, une action par appel, dans la limite de 20 étapes par passage. Avec Claude Code, ces étapes poursuivent une même conversation : seul le dernier résultat est envoyé, le reste est relu depuis le cache du fournisseur. Une réponse illisible est renvoyée à l’agent pour correction ; la mission ne s’arrête qu’après trois de suite, en gardant le travail déjà fait. Une lecture rend 120 lignes au plus, et le modèle reçoit la liste des plages déjà lues. Si la limite est atteinte, les modifications en cours sont conservées : **Relancer** reprend au même point avec 20 étapes de plus, tant que le commit de départ n’a pas changé. Le service appelle les modèles. Les tests s’exécutent dans Docker ou Podman sans réseau. Pour cette boucle, configure un dépôt avec un mode de test **Conteneur** et une image locale.

Le mode **Sélection de fichiers** reste disponible : l’agent choisit les fichiers à lire, puis propose le changement en un passage. Pour celles-ci, Local AI Team prépare et publie une PR par dépôt modifié.

## Niveaux d’autonomie

Dans **Workflow GitHub**, choisis les développeurs, le relecteur, les dépôts et les issues à prendre en charge. Par défaut, le workflow prend les issues portant le label configuré. L’option **Issues ouvertes non assignées** permet de traiter le backlog sans ajouter de label. Les issues verrouillées et les propositions du PM publiées depuis la boîte de réception restent hors de cette sélection automatique. Seules les issues ouvertes par le propriétaire du dépôt, un membre de l’organisation ou un collaborateur sont prises : sur un dépôt public, n’importe qui peut ouvrir une issue, et son texte arrive dans les prompts des agents. Pour confier aux agents l’issue d’une autre personne, relis-la puis pose le label de prise en charge. **Vérifier maintenant** déclenche un contrôle immédiat. Le service vérifie aussi toutes les minutes environ quand il tourne.

| Mode | Fonctionnement |
| --- | --- |
| Manuel | Tu déclenches la mission et valides la publication. |
| PR en brouillon | Local AI Team prend les issues éligibles. Le développeur ouvre la PR en brouillon dès que les tests passent, puis le tech lead la relit sur GitHub. Validée, elle sort du brouillon et t’attend. |
| Jusqu’au merge | Local AI Team ouvre une PR prête pour la revue, attend les contrôles CI configurés et les règles GitHub, puis demande un squash merge du commit relu. |

En mode **PR en brouillon**, l’équipe travaille comme dans un dépôt partagé :

1. Le développeur pousse sa branche et ouvre la PR en brouillon dès que les tests passent. La description reprend son résumé, les résultats des tests et `Closes #N`, pour que le merge ferme l’issue.
   Si aucun test local n’a réussi, par exemple sans commande configurée ou en mode natif Claude Code, la mission attend les Check Runs renseignés dans **Tests et CI** sur le commit poussé, 20 minutes au plus. Leur résultat compte comme celui des tests : le tech lead le reçoit, et un échec renvoie au développeur la fin du journal de la CI.
2. Le tech lead publie sa revue sur la PR, attachée au commit relu : sa conclusion en texte et ses remarques en commentaires sur les lignes du diff, comme une revue humaine. Une remarque hors du diff reste dans le texte, et si GitHub refuse une ligne, toute la revue y est reprise. Avec un seul compte GitHub CLI, c’est une revue de type commentaire : GitHub interdit d’approuver sa propre PR.
   Il ne se limite pas au diff. Il reçoit, au commit relu, l’arborescence, `package.json`, les workflows CI, les fichiers qui citent ceux modifiés et un diff élargi. Il peut ensuite lister, chercher et lire d’autres fichiers en deux étapes au plus, une seule pour un gros diff. Avec Claude Code, chaque étape continue la même conversation : seules les nouvelles lectures sont envoyées, et le reste est relu depuis le cache de Claude, puis la conversation est supprimée. Les autres moteurs renvoient tout le contexte à chaque étape. Après une correction, il relit les changements depuis sa dernière revue et vérifie ses remarques. Cette revue de contrôle passe sur Sonnet quand le tech lead utilise Opus. La proposition entière est relue en mode **Jusqu’au merge**, si la base a changé ou sur **Redemander une revue**. Il n’exécute rien et n’a accès ni aux fichiers `.env`, ni aux clés, ni aux liens symboliques. La revue publiée liste les fichiers transmis. Pour une PR existante, Local AI Team récupère son commit dans une copie temporaire et, à défaut, relit le diff seul.

   Si un agent natif est interrompu (délai, quota, erreur), les fichiers déjà modifiés sont conservés quand ils forment un diff valide. **Relancer** lui fait continuer ce travail, et une pause de quota le reprend à la réouverture.

   Le diff d’une mission est limité à 200 000 octets. Au-delà, le travail est conservé et **Relancer** demande au développeur de le réduire. Un relecteur Ollama est limité à 65 000 caractères.
3. S’il demande des corrections, le développeur pousse un nouveau commit sur la même PR, que le tech lead relit à son tour. S’il valide en laissant des suggestions ou des remarques par ligne, la PR te revient avec elles et **Traiter les remarques du TL** les envoie au développeur. Dans **Workflow**, l’option de traitement automatique des suggestions lui fait faire ce passage avant ta revue, au prix d’un développement et d’une revue de plus. À chaque commit poussé, il répond dans la conversation de la PR. Après deux passages, la PR attend ton intervention.
4. Quand le tech lead valide, la PR sort du brouillon et tu reçois une notification. Le merge reste à toi. Si aucun test n’a réussi, ni local ni sur GitHub, la PR reste en brouillon et la mission affiche **Validée sans test** : vérifie-la avant de fusionner.

Tant que la PR n’est pas fusionnée, la page de la mission propose deux actions, même si le workflow a changé depuis :

- **Traiter les remarques du TL** renvoie au développeur la dernière revue complète : texte, remarques par ligne et suggestions. Il pousse sa correction sur la PR et y répond. S’il ne change rien, il explique pourquoi dans la conversation de la PR.
- **Redemander une revue** fait relire au tech lead le commit actuel de la PR, sans nouveau passage du développeur ni des tests. La nouvelle revue est publiée sur la PR.

Juste avant d’ouvrir la PR, l’issue est relue : si elle a été modifiée ou ne remplit plus les conditions de prise en charge, rien n’est publié et le workflow passe en **bloqué**. Une modification de la CI passe toujours par une validation manuelle.

Avant d’activer le merge autonome, configure une branche GitHub protégée, autorise le squash merge sur le dépôt et renseigne les noms exacts des Check Runs requis dans **Tests et CI**. Le workflow contrôle le SHA exact du commit, exige le succès de ces checks et s’arrête si GitHub demande une revue humaine. Une absence de check maintient la PR en attente. Un échec CI entraîne un arrêt consultable dans la mission. Les modifications de la configuration CI passent par une validation manuelle. En merge autonome, les issues sont traitées une à la fois par projet. Une mission autonome correspond à une issue et à un dépôt.

**Mettre en pause** bloque les nouvelles actions GitHub du workflow. Les opérations déjà lancées peuvent terminer. Le workflow revérifie l’éligibilité et le contenu de l’issue avant de publier ou de fusionner. En mode **Issues ouvertes non assignées**, assigner l’issue pendant son traitement bloque la publication autonome. Une modification de politique exige également un nouveau déclenchement pour les anciennes missions.

### Recherche de secrets

Après les tests de chaque mission de code, Local AI Team cherche des clés et des mots de passe dans les lignes ajoutées. Il refait cette recherche juste avant de publier une PR ou d’intégrer le changement dans un dépôt local. Il n’utilise ni agent, ni token, ni réseau, et rien n’est à installer.

- **Secret possible** : rien n’est publié et le tech lead n’est pas appelé. Le développeur reçoit le fichier, la ligne et le type de secret, puis corrige selon tes réglages. Si c’est une vraie clé, change-la aussi chez son fournisseur : l’agent l’a déjà vue.
- **Fausse alerte** : **Ce ne sont pas des secrets** reprend la mission sans nouveau développement. La valeur n’est plus signalée dans ce dépôt. Seule son empreinte est conservée.
- **Recherche inachevée** : elle ne compte jamais comme un succès. Rien n’est publié tant qu’elle n’aboutit pas.

La recherche reconnaît les formats courants (GitHub, GitLab, AWS, Google, Slack, Stripe, Anthropic, OpenAI, npm, SendGrid, clés privées), les mots de passe dans une adresse et les valeurs aléatoires données à un nom comme `password` ou `apiKey`. Ces deux derniers cas sont ignorés dans les tests et la documentation. Elle ne lit ni les lignes déjà présentes, ni l’historique Git, ni les PR ouvertes par d’autres, et ne cherche pas les failles du code : garde la protection contre l’envoi de secrets de GitHub si elle est disponible.

### Contrôle des dépendances

Quand une mission ajoute ou change des paquets npm, Python, Rust ou Go, Local AI Team les contrôle avant de les installer pour les tests. Il lit `package.json`, `requirements*.txt`, `pyproject.toml` et les fichiers de verrouillage de npm, pnpm, Yarn, Poetry, uv, Cargo et Go, sans agent ni token.

- **À corriger** : paquet ou version inexistants, paquet signalé comme malveillant, faille connue élevée, critique ou de gravité inconnue. Les tests ne sont pas lancés, le tech lead n’est pas appelé et le développeur reçoit la liste. Les failles faibles ou modérées sont affichées sans bloquer, et une faille déjà présente avant la mise à jour n’est pas reprochée à la mission.
- **Accepter ces dépendances** : la mission reprend à ses tests, et ces points ne sont plus signalés dans ce dépôt pour les mêmes versions.
- **Contrôle inachevé** (pas de réseau, service en panne) : jamais un succès. **Relancer les tests** recommence.

Le contrôle envoie le nom et la version des paquets modifiés à npm ou PyPI, qui disent s’ils existent, et à [OSV.dev](https://osv.dev), qui connaît leurs failles. Pour Rust et Go, seul OSV.dev est interrogé. Les paquets d’un registre privé déclaré dans le `.npmrc` du dépôt ou dans `requirements.txt` ne sont pas envoyés, ni les modules Go du même propriétaire que le projet. Une mission confidentielle strictement locale n’envoie rien. Pour tout couper, choisis **Non** dans **Dépôts → Tests et CI → Contrôle des dépendances ajoutées**.

Les autres fichiers (Java, Ruby, PHP, Bun, Pipenv, PDM) ne sont pas lus : la mission les affiche comme **non contrôlés**. Le contrôle ne dit pas si un paquet qui existe est digne de confiance, et n’examine pas les dépendances inchangées. En mode **Outil par outil**, il passe aussi avant chaque test demandé par l’agent.

### Plusieurs développeurs

Le workflow peut avoir une équipe de développeurs et un seul relecteur. Chaque issue prise en charge est confiée à un développeur disponible : il ne travaille pas déjà, son moteur n’est pas au quota de l’abonnement et il peut lire le dépôt. Le workflow préfère un moteur que les autres missions n’utilisent pas, puis garde le même développeur jusqu’à la fin de la mission, corrections comprises. La mission indique qui l’a prise.

**Missions en parallèle** fixe combien d’issues avancent en même temps, de 1 à 4. Le réglage est à 1 par défaut, et toujours à 1 en merge autonome. Le relecteur n’est réservé que pendant ses revues : il relit les missions une par une, dans l’ordre de la file, pendant que les développeurs continuent. Une mission qui attend sa revue affiche **En attente de revue**. Le relecteur ne peut pas être aussi développeur du workflow.

Quelques limites :
- Des développeurs sur le même moteur partagent le même abonnement : ils épuisent le quota plus vite sans aller plus vite. Le gain vient du mélange des moteurs, par exemple Claude Code et Codex.
- Ollama traite les demandes une par une sur une même machine.
- Deux PR ouvertes en même temps sur le même dépôt peuvent entrer en conflit : c’est toi qui fusionnes, et **Mettre à jour la branche** de GitHub règle les cas simples.
- Chaque mission lance ses tests dans son propre conteneur : prévois la mémoire et les processeurs en conséquence.

### Retours GitHub et quotas

En mode **Jusqu’au merge**, l’option de correction autorise un passage supplémentaire sur la PR existante, après l’échec d’un contrôle requis ou une demande de corrections. Le développeur reçoit les demandes de changement et les commentaires du propriétaire, des membres et des collaborateurs du dépôt, jamais ceux d’autres comptes, ainsi que les annotations et, lorsqu’ils sont disponibles, des extraits des logs d’échec Actions. La correction doit passer les tests en conteneur et la revue interne avant publication. GitHub vérifie de nouveau le commit, la CI et les règles de revue avant le merge. L’attente d’une approbation humaine ne déclenche pas de correction.

La section **Abonnements et quotas** du workflow montre, pour chaque CLI, les appels du jour sur tous tes projets et la part de ce projet, l’état du moteur et les limites d’abonnement atteintes sur 7 jours. Elle indique aussi, par agent, les missions traitées et celles fusionnées au premier passage. Le réglage facultatif **Réserver une part de ton quota** limite les appels par jour de ce projet, Ollama en local exclu, pour garder du quota pour tes autres usages. Quand un CLI signale sa limite d’usage, Local AI Team met ce moteur en pause pour tout le service. Les missions concernées restent en file, sans échec, et reprennent après l’heure de reset annoncée, dans le fuseau indiqué par le CLI, ou au bout de 30 minutes si le message n’en donne pas. Une mission reprend à l’étape atteinte : la revue seule si les patchs sont testés, ou l’étape en cours du développement agentique avec ses éditions, tant que le commit de base n’a pas changé. **Reprendre maintenant** lève la pause plus tôt. Une correction de PR en pause ne consomme pas son unique essai. Les tokens mesurés et le coût indiqué par Claude Code, en équivalent API, restent enregistrés mais ne sont pas affichés : avec un abonnement, ils ne correspondent pas à une dépense.

## Issues créées par les agents

Active la préparation de propositions d’issues dans la configuration d’un agent. L’analyse peut préparer jusqu’à trois brouillons, à traiter un par un.

- **Garder pour plus tard** place la proposition dans la liste dédiée de la boîte de réception.
- **Lancer dès que disponible** crée ou réutilise l’issue GitHub et met le développement en file. Pour un dépôt couvert par le workflow autonome du projet, Local AI Team applique le label de prise en charge et utilise le duo et le mode configurés. En mode manuel, l’outil prépare la mission pour ta validation.
- **Écarter** mémorise ton choix et son motif facultatif pour les futures analyses.

Si un brouillon manque à une ancienne analyse ou qu’il reste un dépôt à choisir, utilise **Récupérer un brouillon** lorsque l’action est disponible.

## Faire évoluer Local AI Team avec Local AI Team

1. Versionne Local AI Team dans ton dépôt GitHub et associe son clone comme projet réel.
2. Configure deux agents à partir des scripts **Développeur** et **Tech Lead**.
3. Configure les tests du dépôt avec la commande `npm test`. La CI incluse expose un contrôle GitHub nommé `tests`. Configure-le sur la branche protégée si tu choisis le merge autonome.
4. Marque une petite issue de Local AI Team avec `local-ai-team-ready`. Commence en **PR en brouillon** pour examiner le premier changement et sa revue.
