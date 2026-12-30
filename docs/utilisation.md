# Utiliser Local AI Team

[Documentation](README.md)

## Ton premier objectif

1. Lance `npm run exercise` et colle le chemin affiché dans **Créer mon projet**. Ce dépôt temporaire contient deux tests dont un échoue sur le planning vide.
2. Sur l’accueil, clique sur **Préparer le projet**. Un seul écran réunit le diagnostic de la machine (ce que faisait `npm run doctor`), le moteur des agents, avec ceux détectés en tête, et la commande de test, pré-remplie quand elle est reconnue dans le dépôt. Un message de test vérifie le moteur avant la création du développeur et du relecteur. Les rôles existants sont conservés. Le relecteur peut aussi préparer le plan. Pour un modèle local, sélectionne **Ollama · local** et choisis un modèle dans la liste locale. Le serveur contacte Ollama sur `127.0.0.1:11434`. Les autres moteurs suivent la configuration de leur CLI.
3. La commande `node --test` est reconnue. Garde le conteneur si Docker ou Podman est prêt, sinon choisis **Sur cette machine**.
4. Pour une première analyse en lecture seule, clique sur **Examiner mon dépôt**. Le brief tient compte du script de test Node quand il est présent. Pour passer au développement, écris dans **Que veux-tu faire ?** sur l’accueil : « Afficher Jour de repos quand le planning est vide ».
5. Lis le plan et clique sur **Lancer le développement**, ou ajuste-le avant. Si l’équipe pose une question, réponds-y d’abord. La page de mission montre les étapes, les tests, la revue et les modifications. **Intégrer dans le dépôt** ajoute ensuite le commit à ta branche.

Chaque objectif concerne un dépôt. Le PM prépare la prochaine livraison, le développeur la réalise et un autre agent la relit. Sur un dépôt GitHub, tu peux autoriser la publication en PR brouillon dès le brief.

### Que veux-tu faire ?

L’accueil d’un projet prêt affiche un seul champ de demande. Le service choisit la suite à ta place :

| Ta demande | Ce qui démarre |
| --- | --- |
| Une question (« Pourquoi… », « Comment… », ou une phrase qui finit par « ? ») | Une discussion avec le responsable du plan, dans le contexte du dépôt |
| `#42`, « issue 42 » ou le lien d’une issue GitHub | Une mission de code depuis cette issue, par un seul agent |
| « PR 12 » ou le lien d’une pull request | La relecture de cette PR |
| Tout autre texte | Une mission de code : un seul agent développe, les tests tournent, tu relis |

Le dépôt est celui que nomme le lien ou le texte, sinon le premier du projet. L’équipe est celle que les formulaires proposent par défaut : le Product Manager planifie, le développeur livre, le Tech Lead relit. Le sélecteur à côté du champ change ce choix. **Avec l’équipe : plan et revue** crée un objectif, ou une mission relue pour une issue : prends-le pour un changement sensible (paiement, droits d’accès, données). Les formulaires détaillés restent dans **Travaux**, qui regroupe les objectifs et les missions de code.

Dans **Réglages du projet**, **Demandes confiées depuis l’accueil** fixe le choix par défaut : un seul agent développe et tu relis, ou l’équipe planifie, relit et ouvre une PR brouillon. Une question posée par l’équipe dans son plan, ou une modification de la CI, attend toujours ta réponse.

### À décider

**À décider** (l’ancienne boîte de réception) rassemble ce qui attend ta réponse dans le projet : plans à valider, arbitrages, missions prêtes ou bloquées, puis les propositions des agents. Chaque proposition se retient ou s’écarte directement depuis la liste. Coche plusieurs propositions, ou **Tout sélectionner**, pour décider en une fois, y compris sur plusieurs projets avec **Tout afficher**. Au clavier : `j` et `k` pour naviguer, `Entrée` pour ouvrir, `x` pour sélectionner, `a` pour retenir, `e` pour écarter. Le compteur de la barre latérale additionne toutes ces décisions.

Renseigne un **critère de réussite** pour suivre un objectif sur plusieurs livraisons. Après la fusion de la PR ou l’application locale du patch, enregistre le résultat observé pour terminer l’objectif ou lancer une nouvelle planification. Si la PR est fermée sans fusion, choisis **Préparer une autre livraison**. L’agence conserve l’historique. Sur GitHub, une **commande de vérification** facultative s’exécute sur le commit fusionné avec le mode de test du dépôt. Un succès clôt l’objectif. Après un échec, tu peux **Relancer la vérification** sur le même commit.

L’accueil commence par ce qui s’est passé **depuis ta dernière visite**, sur tous tes projets de développement : missions à débloquer, missions prêtes à valider et livraisons, chacune comptée une fois dans son état actuel. Clique sur un compteur pour voir les éléments. Une visite se termine après 30 minutes sans activité : recharger la page garde donc le même récapitulatif, propre à chaque navigateur. Les missions confidentielles n’y figurent pas.

Viennent ensuite les décisions, avec la cause de chaque arrêt et **Relancer** quand une nouvelle tentative est possible, puis le travail en cours, avec la raison d’une attente de quota, et les cinq dernières livraisons.

Les chiffres sont repliés en bas de page. L’accueil suit aussi les fusions GitHub. La section **Productivité** compte les missions lancées au cours des 30 derniers jours selon leur état et affiche l’âge du plus ancien blocage ouvert. Elle mesure aussi le délai médian jusqu’au merge, les interventions manuelles et la part des missions fusionnées sur le commit proposé après revue sans reprise manuelle du code. Une relance des tests compte comme une intervention.

## Équipe et scripts de départ

La barre latérale d’un projet garde en haut ce qui sert chaque jour (**Accueil**, **À décider**, **Discussions**, **Travaux**) et range sous **Réglages** ce qui se configure une fois : agents, dépôts, workflow GitHub, planification, mémoire et activité.

Dans **Agents**, choisis un script Product Manager, Développeur, Tech Lead, QA ou Expert technique, puis adapte le rôle et les instructions au projet. Ces scripts sont des consignes éditables pour le modèle. Un agent peut être limité à certains dépôts. Sur Mac, Local AI Team empêche la mise en veille automatique pendant qu’un agent travaille, car elle interrompt ses appels. Un Mac dont le capot est fermé, ou dont l’écran est déjà éteint sur batterie, peut quand même s’endormir. Le temps de veille ne compte pas dans le délai des CLI. `LOCAL_AI_TEAM_KEEP_AWAKE=off` désactive ce comportement. Le délai maximal par appel au CLI vaut 5 minutes par défaut et se règle par agent (1 à 60 minutes), dans **Options avancées**. Une mission relancée après un dépassement de délai double ce délai pour elle seule, à chaque nouveau dépassement, jusqu’à 60 minutes : inutile de modifier l’agent pour une mission plus longue que les autres. Un agent, une planification ou un projet se supprime depuis sa fenêtre de configuration, sauf pendant une mission en cours ou si le workflow GitHub l’utilise.

### Tests détectés automatiquement

Quand une mission arrive sur un dépôt sans commande de test, Local AI Team la déduit des fichiers à la racine du commit proposé, puis l’enregistre pour les missions suivantes. Un dépôt qui réunit plusieurs projets dans des sous-dossiers (monorepo) n’est pas encore reconnu : configure ses tests à la main dans **Tests et CI**.

| Fichier | Commande | Image en conteneur |
| --- | --- | --- |
| `package.json` avec un script `test` | `npm test` | `node:22-alpine` |
| `pom.xml` | `mvn -q test` | `maven:3-eclipse-temurin-21` |
| `build.gradle` ou `build.gradle.kts` | `./gradlew test` ou `gradle test` | `gradle:8-jdk21` |
| `go.mod` | `go test ./...` | `golang:1-alpine` |
| `Cargo.toml` | `cargo test` | `rust:1-slim` |
| `pyproject.toml`, `setup.py`, `requirements.txt` ou des fichiers `test_*.py` | `python3 -m pytest` si pytest est déclaré, sinon `unittest` | `python:3.12-slim` |

Un dépôt créé par Local AI Team lance ces tests sur cette machine. Tout autre dépôt les lance dans un conteneur sans réseau, avec l’image indiquée, car personne n’a vérifié son code. Le journal signale la détection, et **Tests et CI** la montre : ton propre réglage la remplace et n’est jamais écrasé.

### Installation des dépendances

Le champ **Installation des dépendances** de **Tests et CI** lance une commande avant les tests, avec accès au réseau. La valeur `auto` lit les fichiers du commit :

- `package.json` avec des dépendances : `npm ci` s’il y a un `package-lock.json`, sinon `npm install`, toujours avec `--ignore-scripts` ;
- `requirements.txt` ou `requirements-dev.txt` : un environnement `.venv`, puis `pip install --only-binary=:all:`, placé en tête du `PATH` pendant les tests ;
- rien de déclaré : rien n’est installé.

Les paquets sont choisis par les agents : ils sont installés sans exécuter leur code d’installation, et le tech lead vérifie le nom et l’utilité de chaque nouvelle dépendance en revue. Un paquet qui a besoin de ses scripts d’installation demande une commande écrite à la main, par exemple `npm ci`. Le résultat est gardé en cache tant que ces fichiers ne changent pas : les 8 installations les plus récentes, dans la limite de 2 Go, réglable avec `LOCAL_AI_TEAM_DEPS_CACHE_MB`. En conteneur, l’installation tourne dans un premier conteneur avec réseau, et les tests dans un second sans réseau.

Maven, Gradle, Go et Cargo téléchargent eux-mêmes leurs dépendances quand les tests tournent sur cette machine. En conteneur, `auto` les télécharge avant, dans un dossier gardé en cache, sans lancer de test : Maven passe Surefire sur un filtre qui ne trouve aucun test, Gradle résout toutes ses configurations, Go compile ses tests sans les lancer, Cargo lance `cargo fetch`.

Un dépôt créé par Local AI Team reçoit `auto` avec ses tests détectés. Pour les autres, c’est toi qui l’actives.

### Outil absent de cette machine

Pour un dépôt créé par Local AI Team, si l’outil du projet manque, par exemple Go, les tests passent dans son image officielle. Local AI Team ne télécharge cette image qu’après ton accord, donné une fois dans **Tests et CI**, et seulement pour les images du tableau ci-dessus. **Mieux vaut installer l’outil** (`brew install go`) puis choisir **Sur cette machine** : les tests sont plus rapides, sans image de plusieurs centaines de Mo, et tu peux lancer le projet toi-même. Les messages de l’app le rappellent.

Le PM sait quels outils sont installés quand il choisit la stack d’un dépôt neuf, et il préfère l’un d’eux. Une commande introuvable sur cette machine est signalée comme un problème d’environnement : le développeur ne tente pas de corriger un code qui n’y est pour rien.

### Compétences des agents

Dans la fenêtre d’un agent, coche ses **compétences** : de courtes fiches de méthode ajoutées à son prompt, seulement à l’étape où elles servent. Un nouvel agent part avec celles de son rôle, et **Agents → Ajouter les compétences des rôles** les donne aux agents plus anciens qui n’en ont jamais eu : celles du développement pour un développeur, celles de la revue pour un tech lead ou un QA. Un agent existant garde son choix.

| Étape | Compétence | Ce que l’agent fait en plus |
| --- | --- | --- |
| Développement | Tests et cas limites | Ajoute un test pour chaque comportement changé, écrit d’abord le test qui reproduit un bug, pense aux valeurs vides, aux bornes et aux échecs. |
| Revue | Revue sans bruit | Ne garde que les remarques dont il peut citer la ligne et décrire la panne, et ignore les faux positifs courants. Une revue sans remarque est valable. |
| Revue | Erreurs silencieuses | Cherche les `catch` vides, les erreurs changées en liste vide et les valeurs par défaut qui masquent une panne. |
| Revue | Tests du changement | Vérifie que les tests couvrent le comportement modifié, et ne demande des corrections que pour les manques critiques. |
| Revue | Motifs de sécurité | Signale les secrets en dur, les commandes shell ou requêtes SQL construites avec une entrée, le HTML non échappé, les URL et chemins fournis de l’extérieur, les routes sans contrôle d’accès. |

Les fiches sont adaptées d’[ECC](https://github.com/affaan-m/everything-claude-code) (licence MIT), réécrites en quelques lignes et sans ce que nos agents ne peuvent pas faire. Pour mesurer leur effet sur ton projet, utilise **Comparer avec une autre équipe** avec un relecteur qui les a et un autre qui ne les a pas.

Dans **Dépôts → Tests et CI**, configure le mode et la commande par dépôt. Les deux modes utilisent une copie temporaire du commit proposé.

- **Sur cette machine** utilise les outils installés et les droits de ton compte. Réserve ce mode aux dépôts de confiance. Pour Local AI Team, saisis `npm run check && npm test`.
- **Dans un conteneur** utilise Docker ou Podman, avec le réseau coupé. L’image et ses dépendances doivent être disponibles dans le stockage du moteur. Pour choisir Podman, démarre le service avec `LOCAL_AI_TEAM_CONTAINER_ENGINE=podman npm start`. Sur macOS, démarre au besoin la machine Podman avec `podman machine start`.

## Notifications

Sur macOS, Local AI Team affiche une notification quand une décision t’attend : mission prête à valider en mode manuel, arbitrage demandé par un objectif, résultat d’analyse dans **À décider**, échec de mission ou de vérification, PR fermée sans fusion, leçon à revalider, compte Google à reconnecter. Chaque notification mène à l’élément concerné, dans le bon projet, et non à une liste. Pour recevoir les mêmes événements ailleurs, définis `LOCAL_AI_TEAM_WEBHOOK_URL` avec une URL HTTPS : le service y envoie un JSON dont le champ `text` convient aux webhooks entrants de Slack, avec le lien vers la page concernée. `LOCAL_AI_TEAM_NOTIFY=off` désactive les notifications.

## Analyses planifiées et audit Sécurité

Dans **Agents**, choisis le rôle **Sécurité**. La confidentialité stricte par défaut impose Ollama pour l’audit, le développement et la revue. Pour combiner Claude, Codex, Copilot et Ollama, choisis **Autoriser les moteurs externes**. Ces fournisseurs peuvent recevoir des alertes, du code et des corrections. Les anciens rapports stricts restent limités à Ollama. Après activation, enregistre à nouveau les planifications existantes pour autoriser les moteurs externes.

Dans **Planification**, sélectionne cet agent et une fréquence horaire, quotidienne ou hebdomadaire. Par défaut, seul le rapport local est produit. Sous **Sécurité · mises à jour Dependabot**, sélectionne un développeur et un relecteur distinct pour autoriser les PR brouillon sur les dépôts GitHub privés accessibles à toute l’équipe. Chaque rôle utilise le moteur de son agent et accepte un modèle spécifique à la planification. Configure les tests du dépôt et active les alertes Dependabot. Le serveur doit tourner au moment prévu.

Chaque passage examine jusqu’à 25 alertes Dependabot ouvertes par dépôt. Les alertes avec une version corrigée et un manifeste reconnu (Node, Python, Maven, Go, Rust, Ruby ou Composer) sont regroupées par dépôt. Les alertes déjà confiées à une mission sont ignorées, sauf en cas d’échec ou d’annulation. Par défaut, l’agent Sécurité relit la correction. La publication exige une revue favorable, des tests réussis sur le commit et des changements limités aux fichiers de dépendances concernés. Sinon, consulte la mission pour intervenir. Aucune fusion automatique. Les constats de code scanning restent à traiter manuellement.

Une planification en mode PM limite le nombre de propositions par passage et le volume en attente pour son agent dans le projet. Si le plafond est atteint, le passage est ignoré avant tout appel au modèle. Après le premier passage, l’analyse reçoit le delta entre les commits des clones locaux, les PR fusionnées, les issues GitHub ouvertes ou mises à jour et les motifs conservés sur les propositions écartées. Les sources GitHub indisponibles sont signalées.

Le rapport rassemble les lockfiles présents, les alertes ouvertes de Dependabot et de code scanning accessibles via GitHub, ainsi que des extraits bornés des fichiers source modifiés ou cités par les alertes au commit analysé. La présence d’un lockfile ne constitue pas un scan OSV. Les constats restent dans la boîte de réception locale. Une correction issue de ce rapport passe par deux agents distincts et peut être publiée en PR brouillon sur un dépôt GitHub privé.
