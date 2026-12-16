import { brandReady, prose, visualTools } from './ui.js';
import { memoryPage, usagePanel, workflowPage } from './memory-view.js';
import { cancellableRow, detailRoute, discussionTurns, goalRows, goalState, taskRows, taskState } from './missions.js';
import { avatar, button, byId, chip, dateLabel, days, empty, engines, esc, heading, icon, isPreview, items, jobAgent, inboxItems, hasDev, moduleLabels, modulesOf, pageGroups, workspaceById, workspaceRoute, paint, route, runLabels, section, view } from './ui.js';

// What waits for the person in this workspace: proposals, plans to validate and missions to examine.
function decisionWork() {
  if (!view.project || !hasDev()) return { goals: [], tasks: [] };
  return { goals: items('runs').filter(run => run.objective && goalState(run)[0] === 'decision'),
    tasks: items('tasks').filter(task => !task.objectiveId && taskState(task)[0] === 'decision') };
}
function sidebar() {
  const work = decisionWork();
  const count = items('inbox').filter(item => item.status === 'pending').length + work.goals.length + work.tasks.length;
  const lessons = items('lessons').filter(item => item.status === 'pending').length;
  const personal = view.project?.type === 'assistant';
  const navigation = pageGroups().map(([label, entries]) => '<div class="workspace-nav-group">' +
    (label ? '<div class="nav-label">' + label + '</div>' : '') + '<nav aria-label="' + (label || 'Espace de travail') + '">' +
    entries.map(([key, glyph, name]) =>
      '<a href="#' + workspaceRoute(key) + '" ' + (view.page === key ? 'aria-current="page" ' : '') + '>' + icon(glyph) +
      '<span>' + name + '</span>' + (key === 'inbox' && count ? '<b>' + count + '</b>' : '') +
      (key === 'memory' && lessons ? '<b>' + lessons + '</b>' : '') + '</a>').join('') + '</nav></div>').join('');
  paint(byId('sidebar'), '<div class="brand"><span class="brand-icon">' + icon('layers') + '</span><span><strong>Local AI Team<span class="brand-dot">.</span></strong></span></div>' +
    (view.state.assistant ? '<a class="assistant-link" href="#assistant"' + (personal ? ' aria-current="location"' : '') + '>' +
      '<span class="tile lilac">' + icon('chat') + '</span><strong>Mon assistant</strong>' + icon('chevron') + '</a>' : '') +
    '<div class="project-menu"><label class="nav-label" for="project-switch">Projets</label>' +
    '<div class="project-picker"><span class="tile project-mark">' + icon('folder') + '</span><select id="project-switch">' +
    (personal || !view.project ? '<option value="" selected>' + (view.state.projects.length ? 'Choisir un projet' : 'Aucun projet') + '</option>' : '') +
    view.state.projects.map(item => '<option value="' + esc(item.id) + '"' + (item.id === view.project?.id ? ' selected' : '') + '>' + esc(item.name) + '</option>').join('') +
    '<option value="new">＋ Nouveau projet</option></select>' + icon('down') + '</div></div>' +
    (view.project ? '<div class="workspace-nav">' + navigation + '</div>' : '') +
    '<div class="sidebar-footer"><span class="online-dot"></span><div><strong>' +
    (isPreview ? 'Aperçu hors ligne' : view.state.serverMode ? 'Serveur protégé' : 'Service local actif') + '</strong><small>Europe/Paris</small></div>' +
    (view.state.serverMode ? '<button class="btn secondary logout" type="button" data-action="logout">Déconnexion</button>' : '') + '</div>');
  byId('sidebar').classList.toggle('open', view.menuOpen);
}

function topbar() {
  const personal = view.project.type === 'assistant';
  paint(byId('topbar'),
    '<div class="breadcrumbs"><button data-action="menu" class="icon-btn mobile-menu" aria-controls="sidebar" aria-label="Ouvrir la navigation" aria-expanded="' + view.menuOpen + '">' + icon('menu') + '</button>' +
    (personal ? '' : '<span>Projets</span>' + icon('chevron')) + '<strong>' + esc(view.project.name) + '</strong></div>' +
    '<div class="top-actions">' + (view.project.sample ? chip('Projet d’exemple', 'sample') : '') +
    (personal ? '' : '<button class="icon-btn" data-action="edit-project" aria-label="Réglages du projet" title="Réglages du projet">' + icon('edit') + '</button>') + '</div>');
}

function agentRows(list, compact = false) {
  if (!list.length) return empty('users', 'Ton équipe prend forme ici', 'Ajoute un agent et choisis les instructions de son rôle.');
  return '<div class="rows">' + list.map(agent =>
    '<div class="data-row"><button class="row-main" data-action="agent" data-id="' + esc(agent.id) + '">' +
    avatar(agent) + '<span class="row-text"><strong>' + esc(agent.name) + '</strong><small>' + esc([agent.role, agent.model].filter(Boolean).join(' · ')) +
    '</small></span>' + chip(engines[agent.cli], agent.cli) + (compact ? '' : icon('chevron')) + '</button>' +
    (!isPreview ? button('Discuter', 'discussion-new', 'chat', 'secondary', agent.id) : '') + '</div>').join('') + '</div>';
}

function scheduleRows(list, compact = false) {
  if (!list.length) return empty('calendar', 'Aucune mission planifiée', 'Choisis une heure fixe ou planifie une mission dès qu’un agent se libère.');
  return '<div class="rows">' + list.map(item => {
    const agent = jobAgent(item.agent);
    const day = item.day === 'daily' ? 'Tous les jours' : days[Number(item.day)];
    const schedule = item.day === 'available' ? 'Dès que disponible' : item.day === 'hourly' ? 'Toutes les heures' : day + ' · ' + item.time;
    const module = item.module ?? 'dev';
    const enabled = view.project.type === 'assistant' || modulesOf(view.project).includes(module);
    const run = item.day === 'available' ? items('runs').find(run => run.scheduleId === item.id) : null;
    const stateLabel = run && run.status !== 'canceled' && (run.status !== 'queued' || item.active) ? runLabels[run.status] : null;
    return '<div class="data-row"><button class="row-main" data-action="schedule" data-id="' + esc(item.id) + '"><span class="tile lilac">' +
      icon('calendar') + '</span><span class="row-text"><strong>' + esc(item.title) + '</strong><small>' +
      esc([view.project.type !== 'assistant' ? moduleLabels[module] : '', schedule, agent?.name, item.model || agent?.model].filter(Boolean).join(' · ')) + '</small></span></button>' +
      (!enabled ? chip('Module désactivé') : '<button class="icon-btn schedule-run" type="button" data-action="schedule-now" data-id="' + esc(item.id) + '" aria-label="Lancer maintenant · ' + esc(item.title) + '" title="Lancer maintenant">' + icon('play') + '</button>') +
      (enabled && stateLabel ? chip(stateLabel[0], stateLabel[1]) : '') +
      (!enabled ? '' : compact ? (stateLabel ? '' : chip(item.active ? 'Actif' : 'En pause', item.active ? 'green' : '')) :
      '<button class="switch" type="button" role="switch" aria-checked="' + item.active + '" aria-label="' + esc(item.title) + '" data-action="toggle" data-id="' + esc(item.id) + '"><span></span></button>') + '</div>';
  }).join('') + '</div>';
}

function activityRows(list) {
  if (!list.length) return empty('activity', 'Aucune mission exécutée', 'Les missions et leurs résultats apparaîtront ici.');
  return '<div class="rows">' + list.map(run => {
    const [label, color, glyph] = run.skipped ? ['Passage ignoré', 'peach', 'clock'] : runLabels[run.status];
    return '<button class="data-row interactive" data-action="run-detail" data-id="' + esc(run.id) + '">' +
      '<span class="tile ' + color + '">' + icon(glyph) + '</span><span class="row-text"><strong>' + esc(run.title) +
      '</strong><small>' + esc([jobAgent(run.agent)?.name, run.model, run.trigger, dateLabel(run.date)].filter(Boolean).join(' · ')) +
      '</small></span>' + chip(label, color) + icon('chevron') + '</button>';
  }).join('') + '</div>';
}
const faceStyles = ['mint', 'apricot', 'iris'];
function robot(style) {
  return '<span aria-hidden="true" class="robot ' + style + '"><i class="antenna"></i><i class="visor"></i><i class="robot-foot"></i></span>';
}
function studioCover(title, description, action) {
  return '<section class="studio-cover"><div class="studio-copy"><h1>' + esc(title) + '</h1>' +
    (description ? '<p>' + esc(description) + '</p>' : '') + action + '</div>' +
    '<div class="studio-art" aria-hidden="true"><div class="studio-orbit"></div><div class="crew">' +
    faceStyles.map(style => '<span class="pod">' + robot(style) + '</span>').join('') + '</div></div></section>';
}
const assistantIntro = 'Trie tes mails, prépare tes réponses et tes relances avec tes agents. Tu relis et tu envoies depuis ta messagerie.';
const communicationIntro = 'Brouillons de posts, notes de version et billets, écrits à partir de l’activité du projet et de tes idées. Tu relis, tu ajustes, tu publies.';

function firstVisit() {
  return studioCover('Monte ton équipe IA.', 'Crée un projet, associe ton dépôt et confie une première mission à tes agents.',
    (isPreview ? '' : button('Composer mon équipe', 'welcome', 'users', 'primary')) + button('Créer mon projet', 'project', 'plus', 'secondary')) +
    '<ol class="first-steps">' + [
      ['folder', 'Choisir un dépôt', 'Utilise un clone local ou importe un dépôt GitHub.'],
      ['users', 'Composer l’équipe', 'Choisis les rôles, les modèles et les consignes.'],
      ['changes', 'Suivre une mission', 'Retrouve les changements, les tests et la revue.']
    ].map(([glyph, title, hint]) => '<li><span class="step-icon">' + icon(glyph) + '</span><h2>' +
      title + '</h2><p>' + hint + '</p></li>').join('') + '</ol>';
}
function teamDeck() {
  const members = items('agents');
  if (!members.length) return '';
  const running = items('runs').filter(run => run.status === 'running');
  const tasks = items('tasks').filter(task => ['building', 'testing', 'reviewing'].includes(task.status));
  return '<section class="team-deck"><div class="deck-head"><h2>L’équipe</h2>' + route('agents', 'Gérer les agents') +
    '</div><div class="team-scroll">' + members.map((member, index) => {
      const analysis = running.find(run => run.agent === member.id);
      const task = tasks.find(task => [task.developer, task.reviewer].includes(member.id));
      let status = 'Disponible';
      if (analysis) status = 'Analyse en cours';
      else if (task) {
        if (task.status === 'reviewing' && task.reviewer === member.id) status = 'En revue';
        else if (task.status === 'building' && task.developer === member.id) status = 'Développe';
        else status = 'En mission';
      }
      return '<button class="member-card" data-action="agent" data-id="' + esc(member.id) + '">' +
        robot(faceStyles[index % faceStyles.length]) + '<span class="member-body"><strong>' + esc(member.name) +
        '</strong><small>' + esc(member.role) + '</small><span class="presence' + (analysis || task ? ' occupied' : '') +
        '">' + status + '</span></span></button>';
    }).join('') + '</div></section>';
}

function overview() {
  if (view.project.type === 'assistant') return studioCover('Mon assistant', assistantIntro, !items('agents').length ? button('Préparer mon assistant', 'prepare-assistant', 'users', 'primary')
    : view.project.accounts?.length ? route('mails', 'Voir mes mails') : route('accounts', 'Connecter ma messagerie')) + (items('agents').length && !isPreview ? askBox() : '');
  if (!hasDev() && modulesOf(view.project).includes('assistant')) return studioCover(view.project.name, assistantIntro, route('accounts', 'Gérer les comptes')) + (items('agents').length && !isPreview ? askBox() : '');
  if (!hasDev()) return studioCover(view.project.name, view.project.description, route('communication', 'Ouvrir Communication')) + (items('agents').length && !isPreview ? askBox() : '');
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
    return '<div class="lane lane-' + key + '">' + section(title, subtitle, rows || '<p class="quiet">' + fallback + '</p>',
      '<span class="lane-count">' + total + '</span>') + '</div>';
  };
  const ready = items('repos').length && items('agents').length >= 2;
  const started = items('runs').length || items('tasks').length || pending.length;
  // The panel below the cover carries the action while the project is not ready.
  const next = !ready ? '' : !items('runs').length && !items('tasks').length ? button('Examiner mon dépôt', 'first-audit', 'book', 'primary', items('repos')[0].id) : '';
  const restart = !isPreview && !view.state.onboardingVersion
    ? '<p class="note">L’interface Local AI Team a été mise à jour. Dans le terminal du serveur, appuie sur Ctrl+C puis relance npm start depuis le dossier local-ai-team pour activer les nouvelles actions.</p>' : '';
  return restart + studioCover(view.project.name, view.project.description, isPreview ? route('work', 'Explorer les travaux') : next) +
    (ready || isPreview ? askBox() : !view.project.sample ? section('Préparer le projet', items('repos').length
      ? 'Un seul écran : le moteur détecté sur cette machine, le développeur et le relecteur, la commande de test du dépôt.'
      : 'Associe d’abord un dépôt, puis prépare l’équipe et les tests en un seul écran.',
      '<div class="page-actions">' + (items('repos').length ? button('Préparer le projet', 'setup-project', 'users', 'primary') : button('Associer un dépôt', 'repo', 'branch', 'primary')) +
      button('Diagnostic local', 'diagnostics', 'check') + '</div>') : '') +
    decisionPortfolio() +
    (!ready && !started && !isPreview ? '' : board('decision', 'À décider', 'Les réponses et validations attendues.', 'Aucune décision en attente.') +
    '<div class="columns">' + board('active', 'En cours', 'Le travail pris en charge par les agents.', 'L’équipe est disponible.') +
    board('delivered', 'Livré', 'Les missions publiées.', 'Les premières livraisons apparaîtront ici.') + '</div>' +
    (started ? deliveryMetrics() + weeklyReviewSection() : '')) + teamDeck();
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
function proposalDecisionRow(item, other) {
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
function communicationPage() {
  const posts = items('posts');
  const by = (...statuses) => posts.filter(post => statuses.includes(post.status));
  const writing = by('drafting', 'failed');
  const group = (title, list) => list.length ? '<h2 class="section-title">' + esc(title) + ' · ' + list.length + '</h2>' + list.map(postCard).join('') : '';
  return heading('Communication', communicationIntro, isPreview ? '' : '<div class="page-actions">' +
    button('Noter une idée', 'post-idea', 'plus', 'primary') + button('Créer une vidéo', 'post-video', 'play') +
    button('Campagne', 'campaign', 'plus') + '</div>') + brandPanel() + videoPanel() +
    (writing.length ? '<section class="panel standalone"><div class="rows">' + writing.map(post => '<div class="data-row"><span class="tile lilac">' + icon('chat') +
      '</span><span class="row-text"><strong>' + esc(post.idea || post.source?.title || postFormats[post.format]) + '</strong><small>' + esc(postFormats[post.format]) +
      (post.error ? ' · ' + esc(post.error) : ' · rédaction en cours') + '</small></span>' +
      (post.status === 'failed' ? button('Relancer', 'post-retry', 'play', 'secondary', post.id) + button('Écarter', 'post-dismiss', '', 'secondary', post.id) : chip('En rédaction', 'neutral')) +
      '</div>').join('') + '</div></section>' : '') +
    (posts.some(post => post.status !== 'dismissed') ? group('À relire', by('review')) + group('Gardés', by('kept')) + group('Publiés', by('published')) :
      '<section class="panel standalone">' + empty('chat', 'Aucun brouillon pour l’instant', hasDev()
        ? 'Note une idée, ou marque une mission « À annoncer » : une fois sa PR fusionnée, un post et une note de version sont préparés.'
        : 'Note une idée : un agent prépare un brouillon avec trois accroches.') + '</section>') +
    '<p class="note">Rien n’est publié automatiquement. Copie le texte vers LinkedIn ou une autre plateforme. Une note de version gardée peut devenir une release GitHub. Les textes gardés servent d’exemples de voix aux brouillons suivants.</p>';
}
const day = 86_400_000;
const googleSteps = ['Dans Google Cloud Console, crée un projet et active les API Gmail et Google Calendar.',
  'Configure l’écran de consentement OAuth (type Externe), puis ajoute ton adresse comme utilisateur de test.',
  'Crée un identifiant « ID client OAuth » de type Application Web, avec l’URI de redirection ci-dessous.',
  'Renseigne ici le Client ID et le secret, puis connecte ton compte.'];
function accountsPage() {
  const { google = {}, accounts = [], connection, confidential = {} } = view.project;
  const connected = accounts.length > 0;
  const documents = '<section class="panel standalone"><h2>Google Docs et Slides</h2>' +
    '<p>Active les API Google Docs et Slides dans Google Cloud. Autorise ensuite les agents dans leurs réglages. Seuls les nouveaux fichiers sont créés, après validation.</p>' +
    (connection?.error ? '<p class="form-error">' + esc(connection.error) + '</p>' : '') +
    (view.project.documentsEnabled ? button('Retirer l’accès local', 'forget-documents', '', 'secondary') :
      google.configured ? button('Connecter Docs et Slides', 'connect-documents', '', 'primary') : '') + '</section>';
  if (!modulesOf(view.project).includes('assistant') && view.project.type !== 'assistant') return heading('Comptes', 'Export de documents') +
    documents + '<section class="panel standalone"><p>URI OAuth · ' + esc(google.redirectUri) + '</p>' +
    (google.fromEnv ? '' : button('Configurer le client Google', 'google-client', 'key', 'secondary')) + '</section>';
  const setup = '<section class="panel standalone"><div class="panel-heading"><h2>Client OAuth Google</h2>' +
    (google.fromEnv ? chip('Variables d’environnement', 'neutral') : button(google.configured ? 'Modifier le client' : 'Renseigner le client', 'google-client', 'key', google.configured ? 'secondary' : 'primary')) + '</div>' +
    '<p class="note">Local AI Team est auto-hébergé : il se connecte avec ton propre client Google. Les mails restent sur ta machine ou ton serveur.</p>' +
    '<ol class="steps">' + googleSteps.map(step => '<li>' + esc(step) + '</li>').join('') + '</ol>' +
    '<p>URI de redirection à déclarer : <code>' + esc(google.redirectUri) + '</code> <button class="btn secondary" type="button" data-action="copy-text" data-text="' + esc(google.redirectUri) + '">Copier</button></p>' +
    '<p class="note">Gmail fait partie des API « restreintes » de Google : une application non vérifiée affiche un avertissement au consentement, ce qui est normal pour un usage personnel. ' +
    'En statut « Testing », Google retire l’accès au bout de 7 jours : publie l’application (bouton « Publier » de l’écran de consentement) pour garder la connexion.</p></section>';
  const list = '<section class="panel standalone"><div class="panel-heading"><h2>Comptes connectés</h2><div class="page-actions">' +
    (google.configured ? button('Vérifier la configuration', 'google-check', 'check', 'secondary') + button(connected ? 'Changer de compte' : 'Connecter Google', 'google-connect', 'mail', connected ? 'secondary' : 'primary') : '') + '</div></div>' +
    (connection?.error ? '<p class="form-error">' + esc(connection.error) + '</p>' : '') +
    (connected ? '<div class="rows">' + accounts.map(account => '<div class="data-row"><span class="tile mint">' + icon('mail') + '</span><span class="row-text"><strong>' +
      esc(account.email) + '</strong><small>' + (account.error ? esc(account.error) : 'Connecté le ' + esc(dateLabel(account.connected)) + ' · lecture des mails et de l’agenda, brouillons') +
      '</small></span>' + (account.error ? chip('À reconnecter', 'amber') : chip('Actif', 'green')) + button('Déconnecter', 'google-disconnect', '', 'secondary', account.id) + '</div>').join('') + '</div>'
      : empty('mail', 'Aucun compte connecté', google.configured ? 'Connecte ton compte Google pour que l’assistant trie tes mails et prépare tes journées.' : 'Renseigne d’abord ton client OAuth Google.')) +
    accounts.filter(account => !account.error && Date.now() - Date.parse(account.connected) < 7 * day).map(account =>
      '<p class="note">Si ton application Google est encore en statut « Testing », Google coupera l’accès de ' + esc(account.email) + ' vers le ' +
      esc(dateLabel(new Date(Date.parse(account.connected) + 7 * day).toISOString())) + '. Publie-la depuis l’écran de consentement pour l’éviter. En cas de coupure, tu es prévenu ici et par notification.</p>').join('') +
    '<p class="note">Aucun mail n’est envoyé par Local AI Team : l’assistant prépare des brouillons, que tu relis et envoies depuis Gmail.</p></section>';
  const routines = view.state.schedules.some(item => item.project === view.project.id && item.routine);
  const team = connected && !routines ? '<section class="panel standalone"><div class="panel-heading"><h2>Routines de l’assistant</h2>' +
    button('Activer les routines', 'prepare-assistant', 'users', 'primary') + '</div><p>Trois planifications : tri des mails toutes les heures, résumé du jour à 8 h et relances à 9 h. Tu peux ensuite les modifier dans Planification.</p></section>' : '';
  const privacy = '<section class="panel standalone"><div class="panel-heading"><h2>Confidentialité</h2>' + button('Modifier', 'assistant-privacy', 'key') + '</div>' +
    '<p>Les mails de ces adresses et domaines, et les conversations marquées confidentielles dans Mails, sont exclus du traitement par les agents.</p>' +
    '<p class="note">' + esc([...(confidential.addresses || []), ...(confidential.domains || []).map(domain => '@' + domain)].join(', ') || 'Aucune règle pour l’instant.') + '</p>' +
    '<p class="note">Le contenu des mails lus par un agent part vers le moteur de cet agent (Claude, Codex, Copilot). Un agent Ollama garde tout sur ta machine.</p></section>';
  // Until the client is set, its setup comes first: nothing else on the page works without it.
  return heading('Comptes', 'Connecte ta messagerie et ton agenda.') + documents + (google.configured ? list + team + setup : setup + list) + privacy;
}
function mailsPage() {
  const { accounts = [], mails = [] } = view.project;
  if (!accounts.length) return heading('Mails', 'Les mails lus par l’assistant, ses étiquettes et tes relances.') +
    '<section class="panel standalone">' + empty('mail', 'Aucun compte connecté', 'Connecte ton compte Google pour commencer.') + '<p>' + route('accounts', 'Ouvrir Comptes') + '</p></section>';
  const projects = view.state.projects.filter(project => !project.sample);
  const tone = { 'à traiter': 'amber', 'à lire': 'neutral', 'sans action': 'green' };
  return heading('Mails', 'Les mails lus par l’assistant. Marque ceux qui attendent une réponse : il proposera une relance.') +
    '<section class="panel standalone">' + (mails.length ? '<div class="rows">' + mails.map(mail => '<div class="data-row mail-row"><span class="tile mint">' + icon('mail') +
      '</span><span class="row-text"><strong>' + esc(mail.subject || '(sans objet)') + '</strong><small>' + esc(mail.from) + ' · ' + esc(dateLabel(mail.date)) +
      (mail.waitingUntil ? ' · relance le ' + esc(dateLabel(mail.waitingUntil)) : '') + '</small></span>' +
      (mail.confidential ? chip('Confidentiel', 'neutral') : mail.label ? chip(mail.label, tone[mail.label]) : '') +
      '<div class="page-actions">' +
      '<button class="btn secondary" type="button" data-action="mail-mark" data-op="waitDays" data-value="' + (mail.waitingUntil ? 0 : 3) + '" data-id="' + esc(mail.id) + '">' +
      (mail.waitingUntil ? 'Ne plus attendre' : 'Attendre une réponse') + '</button>' +
      '<button class="btn secondary" type="button" data-action="mail-mark" data-op="confidential" data-value="' + (mail.confidential ? 'off' : 'on') + '" data-id="' + esc(mail.id) + '">' +
      (mail.confidential ? 'Rendre accessible' : 'Confidentiel') + '</button>' +
      (projects.length ? '<select class="mail-project" data-mail-project="' + esc(mail.id) + '" aria-label="Lier à un projet"><option value="">Lier à un projet</option>' +
        projects.map(project => '<option value="' + esc(project.id) + '">' + esc(project.name) + '</option>').join('') + '</select>' : '') +
      '</div></div>').join('') + '</div>' : empty('mail', 'Aucun mail lu pour l’instant', 'Les mails apparaissent ici dès que l’assistant les a lus, par exemple au prochain tri.')) + '</section>';
}
function listSearch(count) {
  const query = view.searches.get(view.page) || '';
  if (count < 2 && !query) return '';
  return '<div class="list-search"><input type="search" id="list-search" aria-label="Filtrer la liste" placeholder="Rechercher par titre, agent ou statut" value="' +
    esc(query) + '"><span role="status"></span></div>';
}

function otherPage(notes) {
  switch (view.page) {
    case 'discussions': {
      const threads = items('runs').filter(run => run.discussion?.id === run.id);
      return heading('Discussions', hasDev() ? 'Pose une question à l’équipe, puis transforme une décision en mission.' : 'Pose une question à un agent. Il ne modifie rien seul : il propose des actions, événements compris, que tu valides dans la boîte de réception.', button('Nouvelle discussion', 'discussion-new', 'plus', 'primary')) +
        listSearch(threads.length) + '<section class="panel">' + (threads.length ? '<div class="rows">' + threads.map(run => {
          const status = discussionTurns(run.id)[0].status;
          return '<a class="data-row interactive" href="#' + detailRoute('discussion', run.id) + '"><span class="tile mint">' + icon('chat') +
            '</span><span class="row-text"><strong>' + esc(run.title) + '</strong><small>' + esc(jobAgent(run.agent)?.name || 'Agent supprimé') +
            '</small></span>' + (status !== 'done' ? chip(...runLabels[status].slice(0, 2)) : '') + icon('chevron') + '</a>';
        }).join('') + '</div>' : empty('chat', 'Aucune discussion', 'Choisis un agent et envoie ton premier message.')) + '</section>';
    }
    case 'work': {
      const goals = items('runs').filter(run => run.objective);
      const tasks = items('tasks').filter(task => !task.objectiveId);
      return heading('Travaux', 'Retrouve tes missions ou lance un nouveau travail.', '<div class="page-actions">' +
        button('Relire une PR', 'task-pull', 'branch') + button('Depuis une issue', 'task-issue', 'inbox') + button('Mission sans plan', 'task-code', 'changes') +
        (isPreview ? '' : button('Confier un objectif', 'goal-new', 'plus', 'primary')) + '</div>') +
        listSearch(goals.length + tasks.length) + section('Objectifs', 'Le responsable prépare le plan, le développeur livre, un autre agent relit.',
          '<div class="rows">' + (goalRows(goals) || empty('layers', 'Aucun objectif', 'Décris le résultat attendu : le plan t’est soumis avant le développement.')) + '</div>') +
        '<div class="spacer"></div>' +
        section('Missions de code', 'Les missions lancées directement : depuis une issue, une PR à relire ou sans plan.', taskRows(tasks));
    }
    case 'communication':
      return communicationPage();
    case 'accounts':
      return accountsPage();
    case 'mails':
      return mailsPage();
    case 'workflow':
      return workflowPage();
    case 'agents':
      return heading(view.project.type === 'assistant' ? 'Assistante' : 'Agents', view.project.type === 'assistant' ? 'Son moteur, son ton et ses consignes.' : 'Choisis qui intervient sur ' + view.project.name + '.', '<div class="page-actions">' + (!isPreview ? button('Démarrage guidé', 'welcome', 'users', 'secondary') : '') + (hasDev() && !isPreview ? button('Préparer mon équipe', 'prepare-team', 'users') : '') +
        (view.project.type === 'assistant' && !items('agents').length ? button('Préparer mon assistant', 'prepare-assistant', 'users', 'primary') : button('Ajouter un agent', 'agent', 'plus', 'primary')) + '</div>') +
        '<section class="panel standalone">' + agentRows(items('agents')) + '</section>' + (hasDev() ? '' : usagePanel());
    case 'repos':
      return heading('Dépôts', 'Associe les clones Git locaux que les agents peuvent consulter.', button('Ajouter un dépôt', 'repo', 'plus', 'primary')) +
        '<section class="panel standalone">' + (items('repos').length ? '<div class="rows">' + items('repos').map(repo =>
          '<div class="data-row"><span class="tile mint">' + icon('branch') + '</span><span class="row-text"><strong>' + esc(repo.name) +
          '</strong><small>' + esc((repo.local ? 'Local, sans GitHub · ' : '') + (repo.path || 'Dépôt d’exemple')) + '</small></span><div class="page-actions repo-actions">' +
          (!isPreview ? button('Examiner ce dépôt', 'first-audit', 'book', 'secondary', repo.id) : '') +
          button(repo.test?.command ? (repo.test.mode === 'local' ? 'Tests locaux' : 'Tests en conteneur') : 'Tests et CI', 'repo-test', 'check', 'secondary', repo.id) +
          (repo.local ? button('Relier à GitHub', 'repo-github', 'branch', 'secondary', repo.id) : '') +
          button('Dissocier', 'repo-remove', '', 'secondary', repo.id) + '</div></div>').join('') + '</div>' :
          empty('branch', 'Aucun dépôt associé', 'Ajoute le chemin d’un dépôt Git déjà cloné sur ta machine.')) + '</section>';
    case 'schedules':
      return heading(view.project.type === 'assistant' ? 'Routines' : 'Planification', view.project.type === 'assistant' ? 'Ce que ton assistante fait d’elle-même : tri, résumé du jour, relances.' : 'Choisis une heure fixe ou laisse la mission démarrer dès que l’agent est libre.', button(view.project.type === 'assistant' ? 'Ajouter une routine' : 'Planifier une mission', 'schedule', 'plus', 'primary')) +
        '<section class="panel standalone">' + scheduleRows(items('schedules')) + '</section>';
    case 'inbox': {
      const options = [['pending', 'À examiner'], ['accepted', 'Retenues'], ['dismissed', 'Écartées']];
      const inbox = inboxItems();
      const visible = inbox.filter(item => item.status === view.filter);
      const personal = view.project.type === 'assistant';
      const scopes = [['project', personal ? 'Mon assistant' : 'Projet actif'],
        ...Object.entries(moduleLabels).filter(([key]) => !personal || key !== 'assistant'), ['all', 'Tout afficher']];
      const activeScope = personal && view.inboxScope === 'assistant' ? 'project' : view.inboxScope;
      const scope = '<label class="inbox-scope">Afficher <select id="inbox-scope">' + scopes.map(([key, label]) =>
        '<option value="' + key + '"' + (key === activeScope ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>';
      const work = decisionWork();
      const pending = view.filter === 'pending';
      const plans = pending && view.inboxScope === 'project' && work.goals.length + work.tasks.length ? section('Plans et missions', 'Une réponse, une validation ou une publication attend.',
        '<div class="rows decision-list">' + goalRows(work.goals, true) + (work.tasks.length ? taskRows(work.tasks, true).replace(/^<div class="rows">|<\/div>$/g, '') : '') + '</div>') + '<div class="spacer"></div>' : '';
      const batch = pending && visible.length && !isPreview ? '<div class="batch-bar" role="toolbar" aria-label="Décider sur la sélection">' +
        '<label class="check-field"><input type="checkbox" data-select-all> Tout sélectionner</label>' +
        '<button class="btn secondary" type="button" data-action="batch-decision" data-status="dismissed" disabled>Écarter la sélection</button>' +
        '<button class="btn primary" type="button" data-action="batch-decision" data-status="accepted" disabled>' + icon('check') + 'Retenir la sélection</button></div>' : '';
      return heading('À décider', 'Les plans, missions et propositions qui attendent ta réponse.', scope) +
        plans + savedProposals(inbox) +
        '<div class="tabs" aria-label="Filtrer les propositions">' + options.map(([key, label]) => '<button data-action="filter" data-id="' + key +
          '" aria-pressed="' + (key === view.filter) + '">' + label + ' <span>' + inbox.filter(item => item.status === key).length + '</span></button>').join('') + '</div>' +
        '<section class="panel standalone">' + batch + (visible.length ? '<div class="rows decision-list">' + visible.map(item =>
          inboxRow(item, item.title, jobAgent(item.agent)?.name || 'Agent', pending)).join('') + '</div>' :
          empty('inbox', 'Rien à décider ici', 'Les propositions des agents arrivent ici. Tu les retiens ou tu les écartes.')) + '</section>' +
        (pending && visible.length && !isPreview ? '<p class="note shortcuts">Clavier : <kbd>j</kbd> <kbd>k</kbd> pour naviguer, <kbd>Entrée</kbd> pour ouvrir, <kbd>x</kbd> pour sélectionner, <kbd>a</kbd> pour retenir, <kbd>e</kbd> pour écarter.</p>' : '');
    }
    case 'memory':
      return memoryPage(notes);
    case 'activity': {
      const historyRuns = items('runs').filter(run => !run.discussion);
      return heading('Activité', 'Retrouve les résultats et les erreurs de chaque mission.', button('Lancer une mission', 'run', 'play', 'primary')) +
        listSearch(historyRuns.length) + '<section class="panel standalone">' + activityRows(historyRuns) + '</section>';
    }
  }
}

function inboxRow(item, title, subtitle, quick = false) {
  const project = workspaceById(item.project);
  const local = item.project === view.project.id;
  const tag = local ? 'button' : 'a';
  const target = local ? 'data-action="proposal" data-id="' + esc(item.id) + '"' :
    'href="#inbox/' + encodeURIComponent(item.project) + '/' + encodeURIComponent(item.id) + '"';
  const row = '<' + tag + ' class="data-row interactive" ' + target + '>' + avatar(jobAgent(item.agent)) +
    '<span class="row-text"><strong>' + esc(title) + '</strong><small>' +
    esc([subtitle, view.inboxScope !== 'project' ? project?.name : ''].filter(Boolean).join(' · ')) +
    '</small></span>' + icon('chevron') + '</' + tag + '>';
  if (!quick || isPreview) return row;
  // Quick decisions: retain or dismiss without opening the proposal, alone or with the selection.
  const decide = (status, label, glyph) => '<button class="icon-btn quick-decision" type="button" data-action="quick-decision" data-status="' + status + '" data-id="' + esc(item.id) +
    '" data-project="' + esc(item.project) + '" aria-label="' + esc(label + ' · ' + title) + '" title="' + label + '">' + icon(glyph) + '</button>';
  return '<div class="decision-row" data-decision="' + esc(item.id) + '" data-project="' + esc(item.project) + '">' +
    '<input type="checkbox" class="row-select" data-select aria-label="' + esc('Sélectionner · ' + title) + '">' + row +
    decide('dismissed', 'Écarter', 'close') + decide('accepted', 'Retenir', 'check') + '</div>';
}

// The request box: one field for a question, an evolution, an issue or a pull request to review.
function askBox() {
  const draft = view.askDrafts.get(view.project.id);
  const option = (value, label) => '<option value="' + value + '"' + (draft?.intent === value ? ' selected' : '') + '>' + label + '</option>';
  const dev = hasDev() && view.project.type !== 'assistant';
  const hint = dev ? 'Une question ou une issue à rédiger ouvre une discussion. Une demande devient un objectif' + (view.project.objectiveMode === 'draft' ? ', exécuté jusqu’à une PR brouillon' : ' dont tu valides le plan') +
    '. #42 ou un lien d’issue lance une mission, un lien de PR une relecture.' : 'Ta demande ouvre une discussion avec ' + (view.project.type === 'assistant' ? 'ton assistante.' : 'l’agent du projet.');
  return '<form id="ask-form" class="panel ask-box"><label for="ask-text"><strong>Que veux-tu faire ?</strong></label>' +
    '<textarea id="ask-text" name="text" rows="3" maxlength="6000" required placeholder="' + esc(dev ? 'Ex. Afficher « Jour de repos » quand le planning est vide' : view.project.type === 'assistant' ? 'Ex. Qu’est-ce qui m’attend aujourd’hui ?' : 'Ex. Prépare un post pour la prochaine version') + '">' + esc(draft?.text) + '</textarea>' +
    '<div class="ask-actions"><p class="note">' + esc(hint) + '</p>' +
    (dev ? '<select name="intent" aria-label="Type de demande">' + option('auto', 'Laisser choisir') + option('question', 'Question') + option('objective', 'Objectif') + '</select>' : '') +
    '<button class="btn primary" type="submit" aria-keyshortcuts="Control+Enter Meta+Enter" title="Envoyer (Ctrl ou ⌘ + Entrée)">' + icon('arrow') + 'Envoyer</button></div><p class="form-error" role="alert" hidden></p></form>';
}

function savedProposals(inbox) {
  const saved = inbox.flatMap(item => (item.issueDrafts || []).filter(draft => draft.status === 'saved')
    .map(draft => inboxRow(item, draft.title, draft.origin)));
  return saved.length ? section('Gardées pour plus tard', '', '<div class="rows">' + saved.join('') + '</div>') : '';
}


export { decisionEntries, waitingFor, accountsPage, communicationPage, firstVisit, mailsPage, otherPage, overview, sidebar, topbar, weeklyReviewSection };
