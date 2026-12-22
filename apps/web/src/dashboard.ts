import { brandReady, prose, visualTools } from './ui.js';
import { cancellableRow, detailRoute, goalRows, goalState, taskRows, taskState } from './missions.js';
import { avatar, button, chip, dateLabel, esc, icon, isPreview, items, jobAgent, inboxItems, hasDev, moduleLabels, modulesOf, pageGroups, workspaceById, workspaceRoute, section, view } from './ui.js';

// What waits for the person in this workspace: proposals, plans to validate and missions to examine.
function decisionWork() {
  if (!view.project || !hasDev()) return { goals: [], tasks: [] };
  return { goals: items('runs').filter(run => run.objective && goalState(run)[0] === 'decision'),
    tasks: items('tasks').filter(task => !task.objectiveId && taskState(task)[0] === 'decision') };
}
function navigationModel() {
  const work = decisionWork();
  const count = items('inbox').filter(item => item.status === 'pending').length + work.goals.length + work.tasks.length;
  const lessons = items('lessons').filter(item => item.status === 'pending').length;
  const personal = view.project?.type === 'assistant';
  return {
    project: view.project, projects: view.state.projects, assistant: Boolean(view.state.assistant), personal,
    counts: { inbox: count, memory: lessons }, groups: pageGroups(), route: workspaceRoute, icon,
    preview: isPreview, server: Boolean(view.state.serverMode), open: view.menuOpen, page: view.page,
  };
}

const assistantIntro = 'Trie tes mails, prépare tes réponses et tes relances avec tes agents. Tu relis et tu envoies depuis ta messagerie.';
const communicationIntro = 'Brouillons de posts, notes de version et billets, écrits à partir de l’activité du projet et de tes idées. Tu relis, tu ajustes, tu publies.';

function teamDeck() {
  const members = items('agents');
  if (!members.length) return [];
  const running = items('runs').filter(run => run.status === 'running');
  const tasks = items('tasks').filter(task => ['building', 'testing', 'reviewing'].includes(task.status));
  return members.map(member => {
      const analysis = running.find(run => run.agent === member.id);
      const task = tasks.find(task => [task.developer, task.reviewer].includes(member.id));
      let status = 'Disponible';
      if (analysis) status = 'Analyse en cours';
      else if (task) {
        if (task.status === 'reviewing' && task.reviewer === member.id) status = 'En revue';
        else if (task.status === 'building' && task.developer === member.id) status = 'Développe';
        else status = 'En mission';
      }
      return { id: member.id, name: member.name, role: member.role, occupied: Boolean(analysis || task), status };
    });
}

export interface Home {
  title: string;
  description: string;
  preview: boolean;
  first?: boolean;
  setup?: 'repo' | 'team';
  audit?: string;
  assistant?: boolean;
  prepare?: boolean;
  link?: { href: string, label: string };
  ask?: { dev: boolean, text?: string, intent?: string, hint: string, placeholder: string };
  team?: { id: string, name: string, role: string, occupied: boolean, status: string }[];
  portfolio?: string;
  lanes?: { key: string, title: string, subtitle: string, rows: string, total: number, fallback: string }[];
  metrics?: string;
}

function overview(): Home {
  const project = view.project;
  if (!project) return { first: true, preview: isPreview, title: 'Monte ton équipe IA.',
    description: 'Crée un projet, associe ton dépôt et confie une première mission à tes agents.' };
  const home: Home = { title: project.name, description: project.description, preview: isPreview };
  const link = (key: string, label: string) => ({ href: '#' + workspaceRoute(key), label });
  if (project.type === 'assistant' || !hasDev()) {
    if (items('agents').length && !isPreview) home.ask = askBox();
    if (project.type === 'assistant') {
      home.title = 'Mon assistant';
      home.description = assistantIntro;
      if (!items('agents').length) home.prepare = true;
      else home.link = project.accounts?.length ? link('mails', 'Voir mes mails') : link('accounts', 'Connecter ma messagerie');
    } else if (modulesOf(project).includes('assistant')) {
      home.description = assistantIntro;
      home.link = link('accounts', 'Gérer les comptes');
    } else home.link = link('communication', 'Ouvrir Communication');
    return home;
  }
  const goals = items('runs').filter(run => run.objective);
  const grouped = { decision: [], active: [], delivered: [] };
  for (const goal of goals) grouped[goalState(goal)[0]]?.push(goal);
  const standalone = items('tasks').filter(task => !task.objectiveId);
  const pending = items('inbox').filter(item => item.status === 'pending');
  const board = (key, title, subtitle, fallback) => {
    const tasks = standalone.filter(task => taskState(task)[0] === key);
    const decisions = key === 'decision';
    const proposals = decisions ? pending.map(item => proposalDecisionRow(item)).join('') : '';
    const goals = goalRows(grouped[key], decisions);
    const rows = (goals ? '<div class="rows">' + goals + '</div>' : '') + (tasks.length ? taskRows(tasks, decisions) : '') + (proposals ? '<div class="rows">' + proposals + '</div>' : '');
    const total = grouped[key].length + tasks.length + (key === 'decision' ? pending.length : 0);
    return { key, title, subtitle, rows, total, fallback };
  };
  const ready = items('repos').length && items('agents').length >= 2;
  const started = items('runs').length || items('tasks').length || pending.length;
  if (isPreview) home.link = link('work', 'Explorer les travaux');
  else if (ready && !items('runs').length && !items('tasks').length) home.audit = items('repos')[0].id;
  if (ready || isPreview) home.ask = askBox();
  else if (!project.sample) home.setup = items('repos').length ? 'team' : 'repo';
  home.portfolio = decisionPortfolio();
  if (ready || started || isPreview) {
    home.lanes = [
      board('decision', 'À décider', 'Les réponses et validations attendues.', 'Aucune décision en attente.'),
      board('active', 'En cours', 'Le travail pris en charge par les agents.', 'L’équipe est disponible.'),
      board('delivered', 'Livré', 'Les missions publiées.', 'Les premières livraisons apparaîtront ici.'),
    ];
    if (started) home.metrics = deliveryMetrics() + weeklyReviewSection();
  }
  home.team = teamDeck();
  return home;
}
// What a decision is, what waiting costs and what the person can choose.
const decisionKinds = {
  validation: ['Validation', 'Sans réponse, rien n’avance : le travail reste prêt mais non livré.', 'Valider, demander des corrections ou écarter.'],
  arbitrage: ['Arbitrage', 'Sans réponse, l’agent ne peut pas poursuivre.', 'Répondre à la question ou annuler.'],
  blocage: ['Blocage', 'Sans intervention, la livraison reste à l’arrêt.', 'Relancer, corriger ou annuler.'],
};
const blockedLabels = ['Workflow bloqué', 'Tests bloqués', 'PR fermée', 'Échec'];
// Time spent waiting, in whole days or hours; empty when the date is missing or in the future.
function waitingFor(date, now = Date.now()) {
  const since = Date.parse(date);
  if (!Number.isFinite(since) || since > now) return '';
  const hours = Math.floor((now - since) / 3_600_000);
  return hours < 1 ? 'depuis moins d’1 h' : hours < 48 ? 'depuis ' + hours + ' h' : 'depuis ' + Math.floor(hours / 24) + ' j';
}
// Pending decisions of the other projects, once each: private spaces and samples stay out.
function decisionEntries(now = Date.now()) {
  const seen = new Map();
  const entries = [];
  // A duplicate never loses information: the first valid date found is kept.
  const add = entry => {
    const key = entry.type + ':' + entry.id;
    const known = seen.get(key);
    if (!known) { seen.set(key, entry); entries.push(entry); }
    else if (!Number.isFinite(Date.parse(known.date)) && Number.isFinite(Date.parse(entry.date))) known.date = entry.date;
  };
  const visible = view.state.projects.filter(item => item.id !== view.project.id && !item.sample && item.type !== 'assistant' && (item.modules ?? ['dev']).includes('dev'));
  for (const other of visible) {
    for (const run of view.state.runs.filter(run => run.project === other.id && run.objective && !run.confidential)) {
      const [lane, label] = goalState(run);
      if (lane !== 'decision') continue;
      const kind = run.objective.question && run.status === 'done' && !view.state.tasks.some(task => task.id === run.objective.task) ? 'arbitrage'
        : blockedLabels.includes(label) || run.status === 'failed' ? 'blocage' : 'validation';
      add({ type: 'objectif', id: run.id, project: other, title: run.title, label, kind, context: run.objective.question, date: run.date });
    }
    for (const task of view.state.tasks.filter(task => task.project === other.id && !task.objectiveId && !task.confidential)) {
      const [lane, label] = taskState(task);
      if (lane !== 'decision') continue;
      const kind = blockedLabels.includes(label) || task.status === 'failed' ? 'blocage' : 'validation';
      add({ type: 'mission', id: task.id, project: other, title: task.title, label, kind,
        context: task.error || task.automatic?.detail || task.review?.comment, date: kind === 'blocage' ? task.blockedSince || task.date : task.date });
    }
    for (const item of view.state.inbox.filter(item => item.project === other.id && item.status === 'pending' && !item.confidential && (item.module ?? 'dev') !== 'assistant')) {
      add({ type: 'proposition', id: item.id, project: other, title: item.title, label: 'Proposition à examiner', kind: 'validation', date: item.date, proposal: item });
    }
  }
  // Oldest requests first: they are the ones to unblock first.
  return entries.map(entry => ({ ...entry, age: waitingFor(entry.date, now), since: Date.parse(entry.date) || Infinity }))
    .sort((a, b) => a.since - b.since);
}
function decisionPortfolio() {
  const decisions = decisionEntries().map(entry => {
    const [kindLabel, consequence, choices] = decisionKinds[entry.kind];
    const href = entry.type === 'proposition' ? '#inbox/' + encodeURIComponent(entry.project.id) + '/' + encodeURIComponent(entry.id)
      : '#' + detailRoute(entry.type, entry.id, entry.project.id);
    const row = '<a class="data-row interactive" href="' + href + '"><span class="row-text"><strong>' + esc(entry.title) + '</strong><small>' +
      esc([kindLabel, entry.project.name, entry.label, entry.age, entry.context?.slice(0, 140)].filter(Boolean).join(' · ')) + '</small>' +
      '<small>' + esc(consequence + ' ' + choices) + '</small></span>' + icon('chevron') + '</a>';
    return entry.type === 'proposition' ? cancellableRow(row, 'dismiss', entry.id, 'Écarter')
      : cancellableRow(row, entry.type === 'objectif' ? 'goal-cancel' : 'task-cancel', entry.id);
  });
  return decisions.length ? section('À décider sur tes autres projets', '', '<div class="rows">' + decisions.join('') + '</div>') : '';
}
function proposalDecisionRow(item, other?) {
  const control = other ? '<a class="data-row interactive" href="#inbox/' + encodeURIComponent(other.id) + '">' :
    '<button class="data-row interactive" data-action="proposal" data-id="' + esc(item.id) + '">';
  const row = control + '<span class="row-text"><strong>' + esc(item.title) + '</strong><small>' +
    esc(other ? other.name + ' · Proposition à examiner' : 'Proposition à examiner') + '</small></span>' +
    icon('chevron') + (other ? '</a>' : '</button>');
  return cancellableRow(row, 'dismiss', item.id, 'Écarter');
}
function weeklyReviewSection() {
  const review = view.state.reviews?.[view.project.id];
  if (isPreview || view.project.sample || !review) return '';
  const needs = review.needsAttention || [];
  const attention = needs.length ? '<div class="rows">' + needs.map(item =>
    '<a class="data-row interactive" href="#' + detailRoute('mission', item.id, view.project.id) + '"><span class="row-text"><strong>' + esc(item.title) +
    '</strong><small>Demande une intervention</small></span>' + icon('chevron') + '</a>').join('') + '</div>' : '';
  const subtitle = 'Sept derniers jours comparés aux sept précédents';
  if (!review.enough) return section('Bilan de la semaine', subtitle,
    '<p class="muted">Données insuffisantes : aucune mission ni aucun objectif sur les deux dernières semaines.</p>' + attention);
  const sign = value => value > 0 ? '+' + value : String(value);
  const kinds = [['launched', 'Missions lancées', 'mission'], ['merged', 'Changements intégrés', 'mission'], ['verified', 'Objectifs vérifiés', 'objectif']];
  const links = (items, kind, period) => (items || []).map(item => '<small>' + esc(period) + ' : <a href="#' +
    detailRoute(kind, item.id, view.project.id) + '">' + esc(item.title) + '</a></small>').join('');
  const rows = kinds.map(([key, label, kind]) => '<div class="data-row"><span class="row-text">' + esc(label) +
    '<small>' + esc('Semaine précédente : ' + review.previous[key] + ' · ' + sign(review.change[key])) + '</small>' +
    links(review.current.items?.[key], kind, 'Cette semaine') + links(review.previous.items?.[key], kind, 'Semaine précédente') +
    '</span><strong>' + esc(review.current[key]) + '</strong></div>').join('');
  return section('Bilan de la semaine', subtitle, '<div class="rows">' + rows + '</div>' + attention);
}
function deliveryMetrics() {
  if (isPreview || view.project.sample || !view.state.metrics) return '';
  const metrics = view.state.metrics[view.project.id];
  if (!metrics) return '';
  const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  const hours = (metrics?.median || 0) / 3_600_000;
  const values = [
    ['Missions lancées', metrics.launched],
    ['Fusionnées', metrics.merged],
    ['En cours', metrics.inProgress],
    ['Bloquées', metrics.blocked],
    ...(metrics.canceled ? [['Annulées', metrics.canceled]] : []),
    ...(metrics.replaced ? [['Remplacées après fermeture de PR', metrics.replaced]] : []),
  ];
  if (metrics.total) values.push(
    ['Délai médian jusqu’au merge', hours < 1 ? number.format(hours * 60) + ' min' : number.format(hours) + ' h'],
    ['Interventions manuelles par livraison', number.format(metrics.averageInterventions)],
    ['Fusionnées sans reprise manuelle', metrics.unchanged + ' / ' + metrics.total],
  );
  if (metrics.oldestBlockedAt) {
    const elapsed = Math.max(0, Date.now() - Date.parse(metrics.oldestBlockedAt)) / 3_600_000;
    const age = elapsed >= 24 ? Math.floor(elapsed / 24) + ' j' : elapsed >= 1 ? Math.floor(elapsed) + ' h' : Math.floor(elapsed * 60) + ' min';
    values.push(['Plus ancien blocage ouvert · toutes périodes', age]);
  }
  return section('Productivité', 'Missions lancées sur les 30 derniers jours',
    '<div class="rows">' + values.map(([label, value]) => '<div class="data-row"><span class="row-text">' + esc(label) +
      '</span><strong>' + esc(value) + '</strong></div>').join('') + '</div>',
    button('Actualiser les fusions', 'refresh-deliveries', '', 'secondary'));
}
const postFormats = { post: 'Post LinkedIn', release: 'Note de version', long: 'Newsletter ou billet' };
const postText = post => post.final ?? ((post.hooks?.length ? post.hooks[post.hook ?? 0] + '\n\n' : '') + (post.text || ''));
function postCard(post) {
  const review = post.status === 'review';
  const kept = post.status === 'kept';
  const hooks = review && post.hooks?.length && !post.edited ? '<div class="post-hooks" role="group" aria-label="Accroches">' + post.hooks.map((hook, index) =>
    '<button type="button" class="post-hook" data-action="post-hook" data-id="' + esc(post.id) + '" data-hook="' + index + '" aria-pressed="' + ((post.hook ?? 0) === index) + '">' +
    esc(hook) + '</button>').join('') + '</div>' : '';
  const body = hooks ? post.text : postText(post);
  return '<article class="panel standalone post-card"><div class="panel-heading"><div><h2>' + esc(post.title) + '</h2><p>' + esc(postFormats[post.format]) +
    (post.source?.kind === 'delivery' ? ' · livraison « ' + esc(post.source.title) + ' »' : post.idea ? ' · idée : ' + esc(post.idea.slice(0, 80)) : '') +
    (post.revision ? ' · Git ' + esc(post.revision.slice(0, 8)) : '') +
    [...new Set((post.sources?.pages || []).map(url => new URL(url).hostname))].map(host => ' · ' + esc(host)).join('') +
    (post.consulted?.length ? ' · ' + post.consulted.length + (post.consulted.length === 1 ? ' page lue' : ' pages lues') : '') +
    (post.edited ? ' · corrigé' : '') + '</p></div>' + (post.status === 'published' ? chip('Publié', 'green') : kept ? chip('Gardé', 'mint') : chip('À relire', 'neutral')) + '</div>' +
    hooks + prose(body) + visualTools(post) +
    (post.warnings?.length ? '<p class="form-error">Tics d’écriture à revoir : ' + esc(post.warnings.map(({ tic, count }) => tic + (count > 1 ? ' ×' + count : '')).join(', ')) + '</p>' : '') +
    (post.url ? '<p><a class="text-link" href="' + esc(post.url) + '" target="_blank" rel="noreferrer">Voir la publication' + icon('arrow') + '</a></p>' : '') +
    '<div class="form-actions wrap">' + button('Copier', 'post-copy', '', 'secondary', post.id) +
    (post.format !== 'release' && post.status !== 'published' ? '<a class="btn secondary" href="https://www.linkedin.com/feed/?shareActive=true" target="_blank" rel="noreferrer">Ouvrir LinkedIn</a>' : '') +
    (!isPreview ? button('Générer une vidéo animée', 'post-video', 'play', 'secondary', post.id) : '') +
    (!isPreview && !post.campaign ? button('Créer une campagne', 'campaign', '', 'secondary', post.id) : '') +
    (review || kept ? button('Modifier', 'post-edit', 'edit', 'secondary', post.id) : '') +
    (review ? button('Écarter', 'post-dismiss', '', 'secondary', post.id) + button('Garder', 'post-keep', 'check', 'primary', post.id) : '') +
    (kept && post.format === 'release' ? button('Publier la release GitHub', 'post-release', 'branch', 'primary', post.id) : '') +
    (kept && post.format !== 'release' ? button('Marquer publié', 'post-published', 'check', 'primary', post.id) : '') + '</div></article>';
}
function brandPanel() {
  if (isPreview) return '';
  const brand = view.project.brand || {};
  const ready = brandReady(brand);
  // Colors go through SVG attributes: the content policy refuses inline styles.
  const swatch = color => '<svg class="swatch" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="' + esc(color) + '" stroke="#d9d5e3"/></svg>';
  return '<section class="panel standalone brand-panel">' + (ready ? (brand.logo ? '<img src="' + esc(brand.logo) + '" alt="Logo du projet">' : '') + swatch(brand.background) + swatch(brand.accent) : '') +
    '<span class="row-text"><strong>Charte</strong><small>' + esc(!ready ? 'Automatique : déduite de ton site, sinon choisie par l’agent au premier visuel.'
      : brand.mode !== 'auto' ? 'Personnalisée' : brand.origin === 'agent' ? 'Choisie par l’agent' : 'Déduite de ' + brand.origin) + '</small></span>' +
    button(ready ? 'Modifier' : 'Régler la charte', 'brand', 'edit', 'secondary') + '</section>';
}
function videoPanel() {
  const videos = view.project.videos || [];
  if (isPreview || !videos.length) return '';
  const engine = view.state.videoEngine;
  return '<h2 class="section-title">Vidéos · ' + videos.length + '</h2>' + videos.map(video => {
    const { id, status, voice } = video;
    const url = format => esc('/api/video?' + new URLSearchParams({ project: view.project.id, id, format }));
    const done = status === 'ready';
    const progress = engine?.progress?.[id] || 0;
    return '<article class="panel standalone video-card">' +
      (done ? '<video controls preload="metadata" playsinline aria-label="' + esc(video.title) + '" src="' + url('mp4') + '"></video>' : '') +
      '<div><h3>' + esc(video.title) + '</h3><p class="note">' + esc(dateLabel(video.date)) + ' · ' +
      (engine?.themes?.[video.theme] ? esc(engine.themes[video.theme]) + ' · ' : '') + esc(engine?.voices[voice] || 'Sans voix') + (video.music ? ' · Musique' : '') + '</p>' +
      (status === 'running' ? '<p>Montage en cours · ' + progress + ' %</p><progress max="100" value="' + progress + '"></progress>' +
        button('Annuler le rendu', 'video-cancel', '', 'secondary', id)
        : (done ? '' : '<p class="form-error">' + esc(video.error) + '</p>') + '<div class="page-actions">' +
        (done ? '<a class="btn primary" href="' + url('mp4') + '&amp;download=1" download>MP4</a>' +
          '<a class="btn secondary" href="' + url('srt') + '&amp;download=1" download>Sous-titres SRT</a>' : '') +
        button(done ? 'Créer une variante' : 'Reprendre', 'video-edit', 'edit', 'secondary', id) +
        button('Supprimer', 'video-remove', '', 'secondary', id) + '</div>') + '</div></article>';
  }).join('');
}
function communication() {
  const posts = items('posts');
  return {
    intro: communicationIntro, preview: isPreview, dev: hasDev(), brand: brandPanel(), videos: videoPanel(),
    writing: posts.filter(post => ['drafting', 'failed'].includes(post.status)).map(post => ({
      id: post.id, title: post.idea || post.source?.title || postFormats[post.format],
      format: postFormats[post.format], error: post.error, failed: post.status === 'failed',
    })),
    groups: [['review', 'À relire'], ['kept', 'Gardés'], ['published', 'Publiés']].map(([status, name]) => ({
      name, cards: posts.filter(post => post.status === status).map(post => ({ id: post.id, html: postCard(post) })),
    })).filter(group => group.cards.length),
  };
}
const day = 86_400_000;
const googleSteps = ['Dans Google Cloud Console, crée un projet et active les API Gmail et Google Calendar.',
  'Configure l’écran de consentement OAuth (type Externe), puis ajoute ton adresse comme utilisateur de test.',
  'Crée un identifiant « ID client OAuth » de type Application Web, avec l’URI de redirection ci-dessous.',
  'Renseigne ici le Client ID et le secret, puis connecte ton compte.'];
function accountsPage() {
  const { google = {}, accounts = [], connection, confidential = {} } = view.project;
  return {
    google, steps: googleSteps, error: connection?.error, documents: Boolean(view.project.documentsEnabled),
    assistant: modulesOf(view.project).includes('assistant') || view.project.type === 'assistant',
    routines: view.state.schedules.some(item => item.project === view.project.id && item.routine),
    privacy: [...(confidential.addresses || []), ...(confidential.domains || []).map(domain => '@' + domain)].join(', '),
    accounts: accounts.map(account => {
      const expires = Date.parse(account.connected) + 7 * day;
      return { id: account.id, email: account.email, error: account.error, connected: dateLabel(account.connected),
        expires: !account.error && expires > Date.now() ? dateLabel(new Date(expires).toISOString()) : undefined };
    }),
  };
}
function decisions() {
  const inbox = inboxItems();
  const personal = view.project.type === 'assistant';
  const work = decisionWork();
  const pending = view.filter === 'pending';
  const rows = inbox.filter(item => item.status === view.filter).map(item => {
    const agent = jobAgent(item.agent);
    const projectName = view.inboxScope === 'project' ? '' : workspaceById(item.project)?.name;
    return {
      id: item.id, project: item.project, title: item.title, avatar: avatar(agent),
      subtitle: [agent?.name || 'Agent', projectName].filter(Boolean).join(' · '),
      href: item.project === view.project.id ? undefined : '#inbox/' + encodeURIComponent(item.project) + '/' + encodeURIComponent(item.id),
    };
  });
  return {
    rows, batch: Boolean(pending && rows.length && !isPreview), saved: savedProposals(inbox), filter: view.filter,
    choices: [{ status: 'dismissed', label: 'Écarter', glyph: 'close' }, { status: 'accepted', label: 'Retenir', glyph: 'check' }],
    scopes: [['project', personal ? 'Mon assistant' : 'Projet actif'],
      ...Object.entries(moduleLabels).filter(([key]) => !personal || key !== 'assistant'), ['all', 'Tout afficher']],
    scope: personal && view.inboxScope === 'assistant' ? 'project' : view.inboxScope,
    tabs: [['pending', 'À examiner'], ['accepted', 'Retenues'], ['dismissed', 'Écartées']].map(([key, name]) =>
      ({ key, name, count: inbox.filter(item => item.status === key).length })),
    plans: pending && view.inboxScope === 'project' ? goalRows(work.goals, true) +
      (work.tasks.length ? taskRows(work.tasks, true).replace(/^<div class="rows">|<\/div>$/g, '') : '') : '',
  };
}

function inboxRow(item, title, subtitle) {
  const project = workspaceById(item.project);
  const local = item.project === view.project.id;
  const tag = local ? 'button' : 'a';
  const target = local ? 'data-action="proposal" data-id="' + esc(item.id) + '"' :
    'href="#inbox/' + encodeURIComponent(item.project) + '/' + encodeURIComponent(item.id) + '"';
  return '<' + tag + ' class="data-row interactive" ' + target + '>' + avatar(jobAgent(item.agent)) +
    '<span class="row-text"><strong>' + esc(title) + '</strong><small>' +
    esc([subtitle, view.inboxScope !== 'project' ? project?.name : ''].filter(Boolean).join(' · ')) +
    '</small></span>' + icon('chevron') + '</' + tag + '>';
}

// The request box: one field for a question, an evolution, an issue or a pull request to review.
function askBox() {
  const draft = view.askDrafts.get(view.project.id);
  const dev = hasDev() && view.project.type !== 'assistant';
  const hint = dev ? 'Une question ou une issue à rédiger ouvre une discussion. Une demande devient un objectif' + (view.project.objectiveMode === 'draft' ? ', exécuté jusqu’à une PR brouillon' : ' dont tu valides le plan') +
    '. #42 ou un lien d’issue lance une mission, un lien de PR une relecture.' : 'Ta demande ouvre une discussion avec ' + (view.project.type === 'assistant' ? 'ton assistante.' : 'l’agent du projet.');
  return { dev, hint, text: draft?.text, intent: draft?.intent || 'auto',
    placeholder: dev ? 'Ex. Afficher « Jour de repos » quand le planning est vide' : view.project.type === 'assistant'
      ? 'Ex. Qu’est-ce qui m’attend aujourd’hui ?' : 'Ex. Prépare un post pour la prochaine version' };
}

function savedProposals(inbox) {
  const saved = inbox.flatMap(item => (item.issueDrafts || []).filter(draft => draft.status === 'saved')
    .map(draft => inboxRow(item, draft.title, draft.origin)));
  return saved.length ? section('Gardées pour plus tard', '', '<div class="rows">' + saved.join('') + '</div>') : '';
}


export { decisionEntries, waitingFor, accountsPage, communication, decisions, overview, navigationModel, weeklyReviewSection };
