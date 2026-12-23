import type { Project, Scene } from '../../core/types.js';
// The service sends these labels to the editor. The model never supplies drawing instructions.
const videoThemes = {
  auto: 'Automatique',
  agents: 'Agents et robots',
  trace: 'Traçabilité et logistique',
  sport: 'Sport et entraînement',
  data: 'Données et indicateurs',
  dev: 'Développement logiciel',
  nature: 'Nature et environnement',
  shop: 'Commerce et produits',
  editorial: 'Écriture et médias',
  abstract: 'Formes et typographie',
};
const videoAnimations = {
  auto: 'Automatique', page: 'Page qui se remplit', voice: 'Onde sonore', chat: 'Conversation',
  steps: 'Liste à cocher', flow: 'Flux entre les étapes', parcel: 'Colis suivi', route: 'Parcours',
  timer: 'Chronomètre', network: 'Réseau de données', bars: 'Barres animées', code: 'Éditeur de code',
  branch: 'Branches Git', sprout: 'Jeune pousse', sun: 'Soleil', bag: 'Sac de shopping',
  orbit: 'Orbites', layers: 'Plans superposés', team: 'Équipe de robots', robot: 'Robot',
};
const themeScenes: Record<string, string[]> = {
  agents: ['robot', 'team', 'chat'], trace: ['flow', 'parcel', 'route'], sport: ['timer', 'route', 'steps'],
  data: ['network', 'bars', 'flow'], dev: ['code', 'branch', 'steps'], nature: ['sprout', 'sun', 'layers'],
  shop: ['bag', 'parcel', 'chat'], editorial: ['page', 'voice', 'chat'], abstract: ['orbit', 'layers', 'steps'],
};
const videoWords = (value: unknown) => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[-_./]+/g, ' ');
const noRobots = /\b(?:sans|pas de|aucun|eviter?|retirer?|enlever?|supprimer?|no)\s+(?:(?:les|des|de|aucun|le|petits?)\s+)*robots?\b/;

const videoTopics: Array<[string, RegExp]> = [
  ['trace', /\b(?:entity ?flow|tracabilite|traceability|logistique|supply chain|colis|entrepots?|expeditions?|tracking|rfid|epc)\b/],
  ['sport', /\b(?:sports?|sportif\w*|matchs?|entrainements?|tennis|foot(?:ball)?|padel|marathons?|running|course a pied|fitness|cyclisme|athletisme|jogging)\b/],
  ['nature', /\b(?:ecolog\w*|environnemental\w*|environnement|biodiversite|jardins?|plantes?|forets?|durabilite|agriculture|reboisement|nature)\b/],
  ['shop', /\b(?:boutiques?|e ?commerce|shopping|paniers?|magasins?|commandes clients?|promotions?|ventes?|marketplace)\b/],
  ['data', /\b(?:data|donnees|analytics|analyse de donnees|statistiques?|indicateurs?|kpi|tableau de bord|graphiques?|chiffre d affaires|databricks|kafka)\b/],
  ['dev', /\b(?:developpement logiciel|developpeurs?|code source|github|git|pull requests?|commits?|logiciels?|programmation|deploiement)\b/],
  ['editorial', /\b(?:edition|ecriture|podcasts?|journalisme|medias?|redaction|newsletters?|livres?)\b/],
];
function videoTopic(value: unknown) {
  const words = videoWords(value);
  return videoTopics.find(([, pattern]) => pattern.test(words))?.[0];
}

function chooseVideoTheme(project: Project, source = '', direction = '', choice = 'auto', suggestion = '') {
  if (typeof choice !== 'string' || !Object.hasOwn(videoThemes, choice)) throw new Error('Univers vidéo inconnu.');
  if (choice !== 'auto') return choice;
  const brand = project.brand || {};
  const request = videoWords(direction);
  const avoid = noRobots.test(request) || noRobots.test(videoWords(source)) || /\brobots?\b/.test(videoWords(brand.avoid));
  if (/\b(?:minimaliste|sobre|abstrait\w*|typographique|neutre)\b/.test(request)) return 'abstract';
  if (!avoid && /\brobots?\b/.test(request)) return 'agents';
  const directed = videoTopic(request);
  if (directed) return directed;
  if (!avoid && /\blocal ai team\b/.test(request)) return 'agents';
  if (brand.videoTheme && brand.videoTheme !== 'auto' && Object.hasOwn(themeScenes, brand.videoTheme)) {
    return avoid && brand.videoTheme === 'agents' ? 'abstract' : brand.videoTheme;
  }
  const subject = videoTopic(String(source).replace(/https?:\/\/\S+/gi, ' '));
  const identity = videoWords([project.name, brand.site, brand.origin].join(' ').replace(/\b[\w-]+\.github\.io\b/gi, ' '));
  const localTeam = /\blocal ?ai ?team\b/.test(identity + ' ' + videoWords(source));
  // A change of subject can override the project. Mentioning Git in a Local AI Team post is routine.
  if (subject && !(localTeam && subject === 'dev')) return subject;
  if (!avoid && localTeam) return 'agents';
  return videoTopic(identity) || videoTopic(project.description) || videoTopic(project.context?.about) ||
    (videoTopics.some(([key]) => key === brand.siteTopic) && brand.siteTopic) || videoTopic(project.context?.sources?.pages) ||
    (videoTopics.some(([key]) => key === suggestion) && suggestion) || 'abstract';
}

function videoSceneChoice(theme: string, scene: Scene, index: number, previous: string | undefined) {
  const style = scene.style ?? 'auto';
  if (typeof style !== 'string' || !Object.hasOwn(videoAnimations, style)) throw new Error('Animation inconnue.');
  const phrase = scene.title + ' ' + scene.text;
  const words = videoWords(phrase);
  const number = phrase.match(/(?<![\p{L}\d])\d+(?:[.,]\d+)?(?:\s?%|\s?PR\b)?/iu)?.[0];
  const value = number && number.length <= 12 ? number : undefined;
  const cycle = themeScenes[theme];
  if (!Object.hasOwn(themeScenes, theme)) throw new Error('Univers vidéo inconnu.');
  const contextual = {
    trace: /colis|produit|paquet|expedition/.test(words) ? 'parcel' : /trajet|parcours|itineraire/.test(words) ? 'route' : /flux|evenement|etape/.test(words) ? 'flow' : '',
    sport: /parcours|course|piste|itineraire/.test(words) ? 'route' : /chrono|temps|vitesse/.test(words) ? 'timer' : '',
    data: /graphi|indicateur|statisti|tableau de bord/.test(words) ? 'bars' : /flux|pipeline/.test(words) ? 'flow' : '',
    dev: /git|branche|commit|pull request|fusion/.test(words) ? 'branch' : /code|developpe/.test(words) ? 'code' : '',
    agents: /equipe|agents/.test(words) ? 'team' : '',
    shop: /livraison|expedie/.test(words) ? 'parcel' : '',
  }[theme];
  let kind = value ? 'number' : /page blanche|brouillon|redig|ecri[rt]|scenario/.test(words) ? 'page'
    : /voix|sonore|ecout|audio|musique|narration/.test(words) ? 'voice'
    : contextual || (/discu|parle|message|repond/.test(words) ? 'chat'
      : /test|etape|valid|verifi|liste/.test(words) ? 'steps'
      : /\?/.test(words) && ['abstract','agents','editorial'].includes(theme) ? 'chat' : cycle[index % cycle.length]);
  if (style !== 'auto') kind = style;
  else if (kind === previous) kind = cycle.find(candidate => candidate !== previous)!;
  return { style, kind, value };
}

export { videoThemes, videoAnimations, videoTopic, chooseVideoTheme, videoSceneChoice };
