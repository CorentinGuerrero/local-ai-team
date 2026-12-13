import { Idiomorph } from './vendor/idiomorph.js';
import { markdown } from './markdown.js';
const paths = {
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z M3 12l9 5 9-5M3 16l9 5 9-5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m2-7a5 5 0 0 1 4 5v2M16 5a3 3 0 0 1 0 6"/>',
  branch: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><path d="M6 8v8m12-8c0 5-5 5-12 5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-13 5h2m4 0h2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-3 3 3 3m-6 0 2 2"/>',
  inbox: '<path d="M4 4h16l2 11v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4L4 4Zm-2 11h6l2 3h4l2-3h6"/>',
  book: '<path d="M12 6v14m0-13C9 4 5 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-2-1-6-1-9 2Z"/>',
  chat: '<path d="M20 15a3 3 0 0 1-3 3H9l-5 3V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3Z M8 8h8m-8 5h6"/>',
  activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="m8 5 12 7-12 7V5Z"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  spark: '<path d="M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10Z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/>',
  edit: '<path d="m14 5 5 5M5 19l4-1L20 7l-4-4L5 14l-1 6Z"/>',
  changes: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="m9 8-2 2 2 2m6-4 2 2-2 2M8 16h8"/>',
};
const isPreview = false;
const icon = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
// Agent text (results, plans, reviews, replies) is rendered as Markdown; logs and diffs stay monospace.
const prose = text => '<div class="prose">' + markdown(text) + '</div>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
// Daily pages first, then the settings: what serves once does not compete with what serves every day.
const pages = [
  ['overview', 'grid', 'Accueil'], ['inbox', 'inbox', 'À décider'], ...(!isPreview ? [['discussions', 'chat', 'Discussions']] : []), ['work', 'layers', 'Travaux'],
  ['agents', 'users', 'Agents'], ['repos', 'branch', 'Dépôts'], ['workflow', 'activity', 'Workflow GitHub'],
  ['schedules', 'calendar', 'Planification'], ['memory', 'book', 'Mémoire'], ['activity', 'activity', 'Activité'],
];
// Former pages, kept for links and bookmarks: objectives and code missions now share Travaux.
const pageAliases = { objectives: 'work', changes: 'work' };
const moduleLabels = { dev: 'Dev', communication: 'Communication', assistant: 'Mon assistant' };
const devPages = new Set(['work', 'repos', 'workflow']);
const settingsPages = ['agents', 'repos', 'workflow', 'schedules', 'memory', 'activity'];
const modulesOf = project => project?.type === 'assistant' ? [] : project?.modules ?? ['dev'];
const hasDev = () => modulesOf(view.project).includes('dev');
const page = key => pages.find(([name]) => name === key);
// The assistant shows what serves every day first, then its settings. Activity stays reachable by its link.
const assistantGroups = () => [
  ['', [page('overview'), ['mails', 'mail', 'Mails'], page('discussions'), page('inbox')].filter(Boolean)],
  ['Réglages', [['agents', 'users', 'Assistante'], ['schedules', 'calendar', 'Routines'], page('memory'), ['accounts', 'key', 'Comptes']]],
];
const available = key => !devPages.has(key) || hasDev();
const pageGroups = () => view.project?.type === 'assistant' ? assistantGroups() : !view.project ? [['', [page('overview')]]] : [
  ['', ['overview', 'inbox', 'discussions', 'work'].map(page).filter(entry => entry && available(entry[0]))],
  ...(modulesOf(view.project).includes('assistant') ? [['Assistant', [['mails','mail','Mails'],['accounts','key','Comptes']]]] : [['Connecteurs', [['accounts','key','Comptes']]]]),
  ...(modulesOf(view.project).includes('communication') ? [['Communication', [['communication', 'chat', 'Publications']]]] : []),
  ['Réglages', settingsPages.map(page).filter(entry => available(entry[0]))],
];
const workspaceRoute = key => view.project?.type === 'assistant' ? 'assistant/' + key : key;
const workspaceById = id => view.state.projects.find(project => project.id === id) || (view.state.assistant?.id === id ? view.state.assistant : undefined);
const inboxItems = () => {
  if (view.inboxScope === 'project') return items('inbox');
  if (view.inboxScope === 'all') return view.state.inbox;
  return view.state.inbox.filter(item => (item.module ?? 'dev') === view.inboxScope);
};
const engines = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', ollama: 'Ollama · local' };
const modelSuggestions = { claude: ['sonnet', 'opus', 'haiku'], ollama: ['qwen3-coder:30b'], copilot: ['auto', 'gpt-5.4'] };
const taskLabels = { queued: ['En attente', 'peach'], building: ['Développement', 'lilac'], testing: ['Tests en cours', 'lilac'], reviewing: ['En revue', 'lilac'], ready: ['À valider', 'green'], changes: ['Corrections demandées', 'peach'], failed: ['Échec', 'rose'], canceled: ['Annulée', ''] };
const runLabels = { queued: ['En attente', 'peach', 'clock'], done: ['Terminé', 'green', 'check'], failed: ['Échec', 'rose', 'close'], running: ['En cours', 'lilac', 'clock'], canceled: ['Annulé', '', 'close'] };
const roleScripts = {
  pm: { role: 'Product Manager', script: 'Adopte une posture de vision produit, pas d’ingénierie. Pars des personnes qui utilisent le produit : quel problème rencontrent-elles, que cherchent-elles à accomplir, où perdent-elles du temps ou abandonnent-elles ? Propose des évolutions en disant à qui elles servent, quel problème elles résolvent, quelle valeur elles apportent et comment on saura que ça marche. Priorise par impact et clarifie ce qu’on ne fait pas. N’écris ni fichiers, ni architecture, ni solution technique : c’est le travail du développeur et du Tech Lead. Évite les doublons avec les décisions précédentes et signale les hypothèses à valider auprès des utilisateurs.' },
  dev: { role: 'Développeur', script: 'Traduis les critères de la mission en changements limités. Réutilise les conventions du dépôt et préserve le comportement existant. Ajoute les tests nécessaires à la régression et explique les fichiers modifiés, les hypothèses et les vérifications restantes.' },
  lead: { role: 'Tech Lead', script: 'Vérifie les critères d’acceptation, les régressions, la cohérence entre dépôts et les tests exécutés. Priorise les défauts bloquants avec fichier, conséquence et correction attendue. Distingue les observations des risques à vérifier.' },
  qa: { role: 'QA', script: 'Dérive une matrice de tests depuis les critères d’acceptation. Couvre les parcours principaux, les limites et les cas de régression. Pour chaque échec, donne le comportement attendu et le comportement observé. Indique clairement quels tests ont été exécutés.' },
  security: { role: 'Sécurité', script: 'Analyse les alertes et les changements fournis. Cite les preuves, distingue les constats des hypothèses et propose des correctifs. Remets uniquement un rapport confidentiel.' },
  expert: { role: 'Expert technique', script: 'Analyse la question dans le contexte de la stack. Compare des options reproductibles avec leurs impacts sur la maintenance, la performance et les interfaces. Appuie tes conclusions sur des fichiers ou des observations. Signale les décisions qui exigent un arbitrage.' },
};
const testScripts = {
  node: { image: 'node:22-bookworm', command: 'npm test' },
  python: { image: 'python:3.13-bookworm', command: 'python -m unittest discover' },
  maven: { image: 'maven:3.9-eclipse-temurin-21', command: 'mvn -o test' },
  go: { image: 'golang:1.24-bookworm', command: 'go test ./...' },
};
const modes = { manual: 'Manuel', draft: 'PR en brouillon', merge: 'Jusqu’au merge' };
const days = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const dateLabel = date => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(date));
const quotaNote = item => item?.waiting?.daily ? 'Plafond quotidien du projet atteint. Reprise automatique le ' + dateLabel(item.waiting.until) + '.' : item?.waiting ?'Quota ' + (engines[item.waiting.engine] || item.waiting.engine) + ' atteint. Reprise automatique vers ' + dateLabel(item.waiting.until) + '.' : '';
const byId = id => document.getElementById(id);
const view = { askDrafts: new Map(), searches: new Map(), state: null, project: null, inboxScope: 'project', page: 'overview', filter: 'pending', menuOpen: false, activeForm: null };
let timer;
const dialog = byId('dialog');
const items = key => view.state[key].filter(item => item.project === view.project?.id);
const jobAgent = id => view.state.agents.find(agent => agent.id === id);
const initials = name => [...String(name ?? '').trim()][0]?.toUpperCase() || '•';
const avatar = (agent, extra = '') => '<span class="avatar ' + (agent?.cli || 'neutral') + ' ' + extra + '">' + esc(initials(agent?.name)) + '</span>';
const chip = (text, style = '') => '<span class="chip ' + style + '">' + esc(text) + '</span>';
const button = (label, action, glyph, style = 'secondary', id = '') =>
  '<button class="btn ' + style + '" data-action="' + action + '" data-id="' + esc(id) + '">' + (glyph ? icon(glyph) : '') + esc(label) + '</button>';
const route = (key, label) => '<a class="text-link" href="#' + workspaceRoute(key) + '">' + esc(label) + icon('arrow') + '</a>';
const back = (key, label) => '<a class="text-link back" href="#' + workspaceRoute(key) + '">' + icon('arrow') + esc(label) + '</a>';
// Without GitHub, a validated proposal goes on the branch of the repository.
const deliversLocally = task => task.kind === 'code' && Boolean(task.patches?.length) && task.patches.every(patch => !patch.origin);
const empty = (glyph, title, text) => '<div class="empty"><span class="tile lilac">' + icon(glyph) + '</span><strong>' + esc(title) + '</strong><p>' + esc(text) + '</p></div>';
const removeButton = (label, action, id) => id ? '<div class="danger-zone"><button class="btn secondary danger" type="button" data-action="' + action + '" data-id="' + esc(id) + '">' + esc(label) + '</button></div>' : '';
const section = (title, subtitle, content, head = '') => '<section class="panel"><div class="panel-heading"><div><h2>' + title + '</h2><p>' + subtitle + '</p></div>' + head + '</div>' + content + '</section>';

// What an agent received from the project memory, recorded with each analysis and mission.
function memoryPanel(trace, title = 'Mémoire transmise') {
  if (!trace) return '';
  const groups = [['Leçons', trace.lessons, item => item.text], ['Notes', trace.notes, item => item.excerpt], ['Journal', trace.journal, item => item.title]]
    .filter(([, list]) => list?.length);
  const total = groups.reduce((sum, [, list]) => sum + list.length, 0);
  const reason = item => item.matched ? chip('Pertinent', 'memory-match') : chip('Récent');
  return '<details class="panel applied-memory"><summary>' + esc(title) + ' · ' + (total ? total + ' élément' + (total > 1 ? 's' : '') : 'aucun élément') + '</summary>' +
    (total ? '' : '<p class="note">La mémoire du projet était vide pour ce brief.</p>') +
    groups.map(([label, list, text]) => '<h3>' + label + '</h3><ul class="memory-trace">' +
      list.map(item => '<li>' + reason(item) + '<span>' + esc(text(item) || '—') + '</span></li>').join('') + '</ul>').join('') +
    (trace.files?.length ? '<p class="note">Fichiers pris en compte · ' + esc(trace.files.join(', ')) + '</p>' : '') +
    '<p class="note">« Pertinent » : retenu pour ses mots communs avec le brief, les dépôts ou les fichiers, ou pour sa proximité sémantique. « Récent » : complète le contexte dans la limite du budget.</p></details>';
}

// Lists what an analysis received from each repository.
function filesPanel(coverage) {
  if (!coverage?.length) return '';
  const list = (label, values) => values.length ? '<h3>' + label + '</h3><ul class="memory-trace">' +
    values.map(value => '<li><span>' + esc(value) + '</span></li>').join('') + '</ul>' : '';
  return '<details class="panel applied-memory"><summary>Fichiers transmis à l’agent</summary>' + coverage.map(repo =>
    '<p><strong>' + esc(repo.repository) + '</strong></p>' +
    (repo.selectionFailed ? '<p class="note">Sélection indisponible : seul le contexte de base a été transmis.</p>' : '') +
    list('Lus', repo.read) + list('Tronqués', repo.truncated) +
    list('Écartés', repo.excluded.map(file => file.path + ' · ' + file.reason)) +
    (repo.excludedMore ? '<p class="note">Autres fichiers écartés : ' + esc(String(repo.excludedMore)) + '</p>' : '') +
    (repo.unlisted ? '<p class="note">Chemins non proposés à la sélection : ' + esc(String(repo.unlisted)) + '</p>' : '') +
    (repo.read.length + repo.truncated.length ? '' : '<p class="note">Aucun contenu de fichier transmis.</p>')).join('') + '</details>';
}

// Shows the script an agent ran in code mode: what it read, what reached the model, and how it ran.
function scriptPanel(script) {
  if (!script) return '';
  if (script.unavailable) return '<p class="note">Code mode indisponible sur cette machine : l’agent a travaillé sans script. ' + esc(script.unavailable) + '</p>';
  if (script.skipped) return '<p class="note">Code mode · l’agent n’a pas eu besoin de lire de données.</p>';
  const saved = script.readChars > (script.resultChars || 0) ? Math.round((script.readChars - script.resultChars) / 4) : 0;
  const facts = script.error ? ['Échec après ' + script.attempts + ' essai(s)'] : [
    script.calls + ' appel(s) à l’API', (script.durationMs / 1000).toFixed(1).replace('.', ',') + ' s',
    'lu ' + script.readChars.toLocaleString('fr-FR') + ' car.', 'transmis ' + script.resultChars.toLocaleString('fr-FR') + ' car.',
    ...(saved ? ['≈ ' + saved.toLocaleString('fr-FR') + ' tokens évités'] : []), script.attempts > 1 ? script.attempts + ' essais' : ''];
  return '<details class="panel applied-memory script-panel"><summary>Script exécuté · ' + esc(facts.filter(Boolean).join(' · ')) + '</summary>' +
    (script.error ? '<p class="form-error">' + esc(script.error) + '</p>' : '') +
    (script.backend === 'process' && !script.networkIsolated ? '<p class="note">Bac à sable sans conteneur : le réseau du script n’était pas coupé.</p>' : '') +
    '<pre><code>' + esc(script.code) + '</code></pre>' +
    (script.logs?.length ? '<h3>Journal du script</h3><pre>' + esc(script.logs.join('\n')) + '</pre>' : '') + '</details>';
}

// Writes a view. A navigation replaces the markup; a refresh after a state change morphs it, so
// open <details>, focus, selection, scroll and anything typed in a field survive the update.
const preservedAttributes = { DETAILS: ['open'], INPUT: ['value', 'checked'], TEXTAREA: ['value'], OPTION: ['selected'], SELECT: ['value'] };
function paint(element, html) {
  if (!view.morph || !element.firstChild) {
    element.innerHTML = html;
    return;
  }
  Idiomorph.morph(element, html, { morphStyle: 'innerHTML', ignoreActiveValue: true, restoreFocus: true, callbacks: {
    // Slides are painted after the page: they stay as long as their content is the same.
    beforeNodeMorphed: (old, next) => !old.dataset?.visual || old.dataset.visual !== next.dataset?.visual,
    beforeAttributeUpdated: (name, node) => !preservedAttributes[node.tagName]?.includes(name),
  } });
}

async function api(payload) {
  const response = await fetch(payload ? '/api/action' : '/api/state', payload ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  } : undefined);
  return responseBody(response);
}

async function responseBody(response) {
  const body = await response.json();
  // Server mode: a missing or expired session brings back the login screen (see app.js).
  if (response.status === 401) document.dispatchEvent(new Event('session-required'));
  if (!response.ok) throw new Error(body.error || 'Action impossible.');
  return body;
}

function heading(title, subtitle, action = '') {
  return '<div class="page-heading"><div><h1>' + esc(title) + '</h1><p>' + esc(subtitle) + '</p></div>' + action + '</div>';
}

function toast(message, error = false) {
  const box = byId('toast');
  box.textContent = message;
  box.classList.toggle('error', error);
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { box.hidden = true; }, 4500);
}

/** Same rule as communication/brand.mjs: the default colors alone are not a choice. */
const brandReady = brand => brand?.mode ? brand.mode === 'manual' || Boolean(brand.origin)
  : Boolean(brand?.background && (brand.logo || brand.background !== '#152239' || brand.accent !== '#69edc5' || brand.font !== 'sans-serif'));
const stamp = value => {
  let hash = 0;
  for (const char of JSON.stringify(value) || '') hash = (hash * 31 + char.codePointAt(0)) | 0;
  return hash.toString(36);
};
/** Slides of a discussion or of a proposal. The latest ones are painted at once, see app.js. */
function deckPanel(kind, item, { auto = true, actions = '' } = {}) {
  if (!item?.deck && !item?.discussion?.deck) return '';
  const key = kind + ':' + item.id;
  return '<div class="visual-tools">' + button('Présentation 16:9', 'deck-view', '', 'secondary', key + ':landscape') + ' ' + button('Carrousel 4:5', 'deck-view', '', 'secondary', key + ':portrait') + ' ' + actions +
    '<div class="visual-preview" aria-live="polite" data-visual="' + esc(key + stamp([item.deck || item.discussion.deck, workspaceById(item.project)?.brand])) + '"' + (auto ? ' data-auto="' + esc(key) + ':landscape"' : '') + '></div></div>';
}
function visualTools(post, kinds = ['image', 'carousel']) {
  if (!post) return '';
  const text = post.final ?? ((post.hooks?.length ? post.hooks[post.hook ?? 0] + '\n\n' : '') + (post.text || ''));
  const carousel = kinds.includes('carousel');
  return '<div class="visual-tools">' + (kinds.includes('image') ? button('Image', 'post-image', '', 'secondary', post.id) + ' ' : '') +
    (carousel && post.deck ? button('Voir les slides', 'post-carousel', '', 'secondary', post.id) : '') +
    (carousel && post.deck?.illustrated ? '<p class="note">' + post.deck.slides.filter(s => s.svg).length + ' / ' + post.deck.slides.length + ' slides illustrées. Les autres gardent la mise en page classique.</p>' : '') +
    (carousel && post.deckError ? '<p class="form-error">' + esc(post.deckError) + '</p>' : '') +
    (carousel && post.deck && post.deckText !== text ? '<p class="note">Le texte a changé depuis la conception des slides.</p>' : '') +
    '<div class="visual-preview" aria-live="polite" data-visual="' + esc(post.id + stamp([post.deck, text, view.project?.brand])) + '"></div>' +
    (carousel && !isPreview ? '<div class="slides-form">' + '<input data-slides-instruction maxlength="500" aria-label="Consigne pour les slides" placeholder="Consigne facultative, par exemple une maison qui se construit…">' +
      '<label class="check-field"><input type="checkbox" data-slides-art' + (post.deck?.illustrated || post.deck?.slides.some(s => s.svg) ? ' checked' : '') + '> Illustrations sur mesure</label>' +
      button(post.deck ? 'Refaire les slides' : 'Concevoir le carrousel', 'post-slides', '', 'secondary', post.id) + '</div>' : '') + '</div>';
}
function listMatcher(query) {
  const normalize = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const terms = normalize(query).trim().split(/\s+/);
  return value => {
    const text = normalize(value);
    return terms.every(term => text.includes(term));
  };
}
export { listMatcher, back, brandReady, deckPanel, deliversLocally, visualTools };
export { api, pageAliases, avatar, button, byId, chip, filesPanel, scriptPanel, memoryPanel, prose, paint, dateLabel, quotaNote, days, dialog, empty, engines, esc, heading, icon, isPreview, items, jobAgent, modelSuggestions, modes, pages, moduleLabels, modulesOf, hasDev, pageGroups, workspaceRoute, workspaceById, inboxItems, removeButton, responseBody, roleScripts, route, runLabels, section, taskLabels, testScripts, toast, view };
