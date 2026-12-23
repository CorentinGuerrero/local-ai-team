# Modules Communication et Assistant

[Documentation](README.md)

## Modules de projet et assistant personnel

Chaque projet peut combiner **Dev**, **Communication** et **Assistant** dans ses réglages. Le démarrage guidé crée un projet et des agents modifiables. Tu peux le relancer depuis Agents. Au premier démarrage après la mise à jour, les projets existants reçoivent le module Dev avec leurs dépôts, agents et missions. La désactivation de Dev suspend les missions de code en attente et permet de les reprendre en réactivant le module.

| Contexte | Usage |
| --- | --- |
| Dev | Dépôts, missions de code, objectifs, workflow GitHub, et discussions avec le contexte d’un dépôt |
| Communication | Brouillons de posts LinkedIn, notes de version et billets, à partir des livraisons du projet et de tes idées, dans ta voix. |
| Assistant | Mails et agenda du projet. Chaque projet a ses propres comptes et règles de confidentialité. |
| Mon assistant | Espace personnel unique, accessible au-dessus des projets : tri des mails, brouillons de réponse, résumé du jour et relances, à partir de ton compte Google. |

Les discussions avec un agent sont disponibles partout. Les accès sont réglables dans Agents. Les mails et l’agenda nécessitent le profil Assistant, un compte connecté et le code mode. **Supprimer la discussion**, en bas d’une discussion, efface tous ses messages une fois que l’agent a répondu ; un objectif préparé depuis la discussion est conservé avec sa copie de l’échange. Dev et Communication partagent les agents et la mémoire du projet. Les projets et l’assistant utilisent les mêmes mécanismes de planification, de quotas, de notification et de validation. La boîte de réception peut afficher le contexte actif, les propositions Dev, Communication ou Assistant, ou l’ensemble.

## Mon assistant : mails et agenda

L’assistant trie tes mails, prépare des brouillons de réponse, résume ta journée et te rappelle les relances. **Il n’envoie rien** : les brouillons arrivent dans Gmail, où tu les relis et les envoies. Gmail est le seul fournisseur de la v1. Le module `mail` reste indépendant de Gmail, pour accueillir IMAP plus tard.

**Connecter Google.** Local AI Team étant auto-hébergé, tu utilises ton propre client OAuth :

1. Dans [Google Cloud Console](https://console.cloud.google.com/), crée un projet, puis active **Gmail API** et **Google Calendar API**.
2. Configure l’**écran de consentement OAuth** (type Externe). Ajoute ton adresse comme utilisateur de test.
3. Crée un **ID client OAuth** de type *Application Web*. Déclare comme URI de redirection `http://127.0.0.1:4317/oauth/google/callback` en local, ou `LOCAL_AI_TEAM_PUBLIC_URL` suivi de `/oauth/google/callback` en mode serveur.
4. Dans **Mon assistant › Comptes**, renseigne le Client ID et le secret (ou `LOCAL_AI_TEAM_GOOGLE_CLIENT_ID` et `LOCAL_AI_TEAM_GOOGLE_CLIENT_SECRET`), puis clique sur **Connecter Google**.

Les autorisations demandées sont `gmail.readonly`, `gmail.compose` (brouillons), `calendar.readonly` et `calendar.events` (création d’un événement, uniquement après ton acceptation). Un compte connecté avant l’ajout de `calendar.events` doit être reconnecté pour l’accorder. Gmail fait partie des API « restreintes » de Google : une application non vérifiée affiche un avertissement au consentement et reste limitée à 100 utilisateurs, ce qui suffit pour un usage personnel. En statut « Testing », Google retire l’accès au bout de 7 jours : publie l’application depuis l’écran de consentement pour garder la connexion. Pendant les 7 jours qui suivent une connexion, **Comptes** rappelle la date de coupure. Si Google refuse le jeton, une notification te demande de reconnecter le compte au lieu de laisser les routines échouer en silence. Ces règles dépendent de Google : vérifie-les dans sa documentation.

**Vérifier la configuration**, dans **Comptes**, contrôle chaque étape dans l’ordre : client OAuth, compte connecté, jeton, puis un appel réel à Gmail et à Google Agenda. Une API restée désactivée dans Google Cloud est nommée, avec l’endroit où l’activer. L’URI de redirection se copie d’un clic.

**Routines.** Une fois le compte connecté, **Préparer mon assistant** ajoute une assistante en code mode et trois planifications : **Tri des mails** toutes les heures (à traiter, à lire, sans action, avec un brouillon pour chaque mail à traiter), **Résumé du jour** à 8 h (agenda, mails importants, relances) et **Relances** à 9 h. Chaque passage dépose une synthèse dans la boîte de réception. Dans **Mails**, marque un mail « Attendre une réponse » : sans réponse après le délai, une relance est préparée. Tu peux aussi y lier une conversation à un projet ou la rendre confidentielle.

**Graphe des contacts.** L’assistant tient un graphe léger dans `assistant.sqlite` : personnes, organisations (domaine des adresses professionnelles), conversations, événements et projets. Il est rempli à partir des seules données structurées : en-têtes des mails, participants de l’agenda et tes marquages. Aucun LLM n’en extrait d’entités. Avant de répondre, un script peut appeler `graph.contact(expéditeur)` pour joindre les derniers échanges et le projet lié, sans charger toute la boîte. Un lien proposé par un agent n’existe qu’après validation.

**Confidentialité.** Le contenu des mails n’est jamais stocké par Local AI Team : il est lu chez Google quand un agent en a besoin. Il part ensuite vers le moteur de l’agent : Claude, Codex ou Copilot l’envoient à leur fournisseur, alors qu’un agent Ollama garde tout sur ta machine. Les adresses et domaines déclarés dans **Comptes › Confidentialité**, et les conversations marquées confidentielles, sont exclus du traitement.

## Publications et documents

Dans **Communication → Noter une idée** ou **Créer une campagne**, ouvre **Sources** pour joindre un dépôt du projet et jusqu’à trois sites HTTPS publics. L’agent lit jusqu’à cinq pages par site (même nom d’hôte), liens fournis inclus. Il suit les liens directs vers les rubriques produit, présentation, documentation et tarifs, avec un budget de 6 000 caractères par site. L’agent doit avoir accès au dépôt via le module Dev et la permission GitHub. Il reçoit des extraits de documentation du dernier commit local, une liste de fichiers et les derniers titres de commits. Les pages sont lues sans cookies, redirection ni JavaScript (IPv4, 1 Mo par page). Utilise des liens directs sans jeton. Les URL restent associées au brouillon et les extraits partent au modèle sélectionné. Un lien fourni inaccessible interrompt la rédaction. Les pages découvertes inaccessibles sont ignorées.

Dans **Communication → Charte**, ou dans les réglages du projet, choisis l’identité des visuels et des textes, avec un aperçu immédiat :

- **Automatique** (par défaut) : le service lit le site indiqué, sinon un site cité dans tes sources, ton message ou la description du projet. Sans site exploitable, l’agent choisit une palette adaptée au projet. Le résultat est enregistré au premier visuel et reste le même ensuite.
- **Personnalisée** : fond, accent, police et logo (PNG ou JPEG). **Détecter la charte du site** préremplit ces champs.

Les couleurs et la police sont estimées depuis le HTML et jusqu’à trois feuilles CSS de même origine. Le logo détecté doit être un PNG ou un JPEG du même site, 300 Ko maximum. Un logo SVG n’est pas repris.

Dans une **discussion** avec un agent de Communication, ou avec le Product Manager d’un projet Dev, demande des slides ou une présentation : elles s’affichent sous sa réponse, en 16:9 ou en 4:5, avec les exports PDF et PowerPoint. Poursuis la discussion pour les corriger. Si Docs et Slides sont connectés, **Créer dans Google Slides** prépare la demande à valider.

Crée une campagne à partir d’une idée ou d’un brouillon. Dans **À décider**, vérifie les pièces, écarte celles à retirer et retiens le reste. L’image PNG reprend l’accroche du post.

**Concevoir le carrousel** demande à l’agent un plan de 5 à 8 slides à partir du texte : couverture, idée, chiffre, étapes, liste, avant/après, citation et appel à l’action. Le service les met en page avec les couleurs, la police et le logo de la charte. Un chiffre, une citation ou un lien absent du texte n’est pas mis en avant, mais relis les titres et les phrases. Écris une consigne puis clique sur **Refaire les slides** pour corriger le plan. Le PDF (1080 × 1350) contient des images : son texte n’est pas sélectionnable. L’export **PowerPoint (.pptx)** garde des textes, des formes et le logo modifiables, et s’ouvre aussi dans Keynote ou Google Slides. Il utilise Arial, Georgia ou Courier New, présentes sur la plupart des postes, à la place de Manrope et de la police à chasse fixe.

Choisis **Carrousel illustré par l’agent** dans une campagne ou coche **Illustrations sur mesure** sur une publication. En discussion, demande par exemple « Crée un carrousel illustré sur la construction d’une maison en terre crue ». L’agent dessine les formes de chaque page en tenant compte de la charte du projet. Les tracés restent visibles dans le PDF et modifiables dans le PowerPoint. L’export direct Google Slides utilise la mise en page classique sans ces tracés.

L’illustration peut nécessiter un appel supplémentaire et une tentative de correction ciblée. Une page sans dessin valide conserve son contenu. Le lecteur SVG accepte uniquement des formes géométriques simples et des chemins absolus M, L, H, V, Q, C et Z dans un cadre de 100 × 100. Il limite chaque dessin à 24 formes et 3 000 caractères. Les scripts, feuilles de style et ressources externes sont exclus.

Pour exporter vers Google, active les API Docs et Slides, configure le client OAuth dans Comptes puis connecte Docs et Slides. Cette connexion distincte demande uniquement `drive.file`. Coche Google Docs et Slides dans les accès de l’agent. Ouvre un élément retenu dans **À décider**, propose un Doc ou des Slides et valide la nouvelle demande. Ouvre ensuite la demande traitée pour retrouver le lien. Les Slides sont conçues avant la validation, en 16:9, et affichées dans la demande. Dans Google, les textes et les formes restent modifiables, avec les couleurs et la police de la charte. Le logo n’est pas repris : ajoute-le dans Google Slides. Aucun fichier existant du Drive n’est parcouru. Retirer l’accès local efface le jeton enregistré. Tu peux également révoquer l’autorisation dans ton compte Google.

## Communication : posts et notes de version

Le module Communication prépare des brouillons. **Il ne publie rien sur LinkedIn** : tu relis, tu ajustes, tu copies et tu publies toi-même.

- **Livraisons.** Dans un projet qui a Dev et Communication, ouvre une mission de code et clique sur **À annoncer**. Une fois sa PR fusionnée, un post et une note de version sont rédigés et déposés dans la boîte de réception.
- **Idées.** **Noter une idée** dans la page Communication produit un brouillon : post LinkedIn avec trois accroches, newsletter ou billet, ou note de version.
- **Voix.** Un brouillon gardé, corrigé ou non, rejoint les exemples de voix du projet. Les quatre derniers servent aux brouillons suivants, les textes corrigés en priorité. Les consignes de l’agent rédacteur (rôle « Rédactrice », « Communication »…, sinon le premier agent du projet) complètent le ton.
- **Tics d’écriture.** Chaque brouillon est vérifié : tirets cadratins et formules creuses (« dans un monde où », « game changer »…) sont signalés avant la relecture.
- **Publication.** La page Communication classe les brouillons par statut (à relire, gardés, publiés), avec **Copier** et un lien vers LinkedIn. Une note de version gardée peut devenir une **release GitHub**, créée seulement après validation.

Avec le code mode, l’agent rassemble d’abord la matière utile (journal, mémoire, exemples) par un script, puis rédige à partir de ce résumé.

## Vidéos animées

Dans **Communication → Publications → Créer une vidéo**, donne une idée en une phrase ou laisse le champ vide avec **Idée ou carte blanche**. L’agent choisit un angle et propose les scènes et les animations à partir des informations du projet. Si ton texte est déjà écrit, choisis **Texte déjà rédigé**. Sur un brouillon, utilise **Générer une vidéo animée** pour partir de sa dernière version.

- **Sans modèle** par défaut, le découpage reprend le carrousel à jour ou sélectionne jusqu’à huit passages du texte. Il privilégie le début et la fin. Pour maîtriser le découpage, écris une phrase courte par ligne.
- **Avec un agent** autorisé à préparer les publications, utilise Claude Code, Codex, Copilot ou Ollama. Le modèle peut être remplacé pour cette vidéo uniquement. Le texte, la consigne et le ton sont transmis au moteur choisi. Si la charte automatique manque, l’app peut aussi consulter le site et demander une palette. L’éditeur signale un scénario complété ou remplacé à partir du texte source. Relis les faits et les chiffres.
- **Univers visuel** dans la charte du projet ou directement dans l’éditeur pour une seule vidéo. L’app interprète la consigne de mise en scène, même sans modèle. Essaie « Suivre un colis, sans robots » ou « Un univers minimaliste ». En mode automatique, elle utilise des mots-clés du texte, du nom, de la description, de l’adresse du site et du contexte renseigné. Lors d’un import de charte, elle peut aussi retenir un thème détecté dans le texte de la page. Un agent peut suggérer un thème si le contexte ne suffit pas. L’éditeur indique la sélection avant le montage.
- **Réalisation** propose trois niveaux. **Automatique** conserve les animations prédéfinies. **Créatif** laisse l’agent combiner jusqu’à quatre éléments placés automatiquement. **Avancé** lui confie jusqu’à dix calques par scène, leurs trajectoires, tailles, rotations, entrées et transitions. Le minutage suit la durée de la voix. Essaie « Commence par une pile de fiches, puis une page blanche. Termine sur la pile du début. »
- En **Avancé**, l’agent peut dessiner des illustrations SVG originales et animer leurs pièces sur des calques séparés. Avant l’export, le moteur local vérifie trois instants par scène et peut demander une correction des illustrations rejetées, peu visibles ou coupées. Cette vérification technique ne juge pas la fidélité au récit.
- Les deux modes dirigés ajoutent une demande au modèle choisi. Avec un texte existant, laisse l’agent en sélection automatique pour conserver le texte et ne lui confier que les animations. L’éditeur indique les scènes revenues à une animation classique. Tu peux aussi remplacer chaque composition par une animation prédéfinie. Le moteur accepte uniquement des composants et paramètres validés, sans exécuter de code généré.
- **Animations classiques** choisies parmi neuf univers prédéfinis. Les robots sont réservés à Local AI Team ou à un choix explicite. Pour un sujet inconnu, l’app utilise des formes abstraites. Le choix manuel d’une animation est prioritaire pour sa scène. Les variantes conservent l’univers du premier montage.
- **Montage** sur la machine du service, avec les couleurs et le logo du projet quand ils sont disponibles. Ajuste les titres et les phrases, déplace les scènes et laisse le moteur choisir les animations ou choisis-les toi-même. Écoute les extraits des six voix françaises ou sélectionne **Sans voix**. La musique est indépendante.
- **Export** MP4 portrait 1080 × 1350 à 30 images/s avec sous-titres intégrés et fichier SRT séparé. Le minutage suit chaque scène, puis estime les intervalles des phrases longues. Limites de 9 scènes, 150 secondes et un seul rendu simultané. L’interface permet de suivre le rendu, l’annuler, le reprendre ou créer une variante. Aucune publication automatique.

Avec l’image Docker (mode serveur), rien n’est à installer à la main : l’image contient FFmpeg (libx264), `curl` et `uv`, et le démarrage du conteneur lance `scripts/start.sh`, qui supervise l’installateur (`node scripts/setup-video.mjs --auto`) avec un délai maximal indépendant (`LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT` plus 30 s) : à l’expiration ou en cas d’échec, le conteneur sort avec un code non nul sans lancer le serveur. Python 3.12, les dépendances et les modèles sont téléchargés une fois dans `/data/video-engine`, puis réutilisés après chaque déploiement tant que `/data` est un volume persistant. Le conteneur a besoin d’un accès réseau au premier démarrage ; le service n’écoute qu’une fois l’installation terminée, donc un déploiement n’est déclaré sain qu’avec un moteur prêt. L’installation est limitée à 25 minutes (`LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT`, en secondes) : au-delà, le conteneur s’arrête avec un code non nul. Si l’installation échoue (réseau, téléchargement), le conteneur s’arrête avec une erreur visible dans les journaux et se relance selon ta politique de redémarrage.

Pour activer le montage sur macOS ou Linux hors Docker, installe `uv`, `curl` et FFmpeg avec libx264 sur la machine du service. Depuis la racine du dépôt, lance une fois `npm run video:setup`. Cette étape télécharge Python 3.12 et ses dépendances, Manrope, le modèle français Pocket TTS de Kyutai sans clonage et les voix. Recharge la page après installation. Ollama est facultatif.

Le moteur est dans `video-engine/` sous le répertoire de données, configurable séparément par `LOCAL_AI_TEAM_VIDEO_ENGINE`. Les fichiers restent dans `videos/` sous le répertoire de données. Supprimer la vidéo ou son projet efface les exports associés.
