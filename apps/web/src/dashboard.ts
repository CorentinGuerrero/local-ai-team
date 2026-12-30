import type { InboxEntry, Post, Project, Run, Task } from '../../../packages/core/types.js';
import type { RecapKind } from './recap.js';
import type { VNodeChild } from 'vue';
import { h } from 'vue';
import { glyph } from './glyph.js';
import { brandReady, prose, visualTools } from './ui.js';
import { cancellableRow, detailRoute, goalRows, goalState, taskRows, taskState } from './missions.js';
import { recapEntries } from './recap.js';
import { avatar, button, chip, dateLabel, textValue, isPreview, items, jobAgent, inboxItems, hasDev, moduleLabels, modulesOf, pageGroups, workspaceById, workspaceRoute, section, view } from './ui.js';

type Titled = { id: string; title: string };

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
    project: view.project, projects: view.state!.projects, assistant: Boolean(view.state!.assistant), personal,
    counts: { inbox: count, memory: lessons }, groups: pageGroups(), route: workspaceRoute,
    preview: isPreview, server: Boolean(view.state!.serverMode), open: view.menuOpen, page: view.page,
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
  /** Work has started: the banner makes room for what matters. */
  compact?: boolean;
  recap?: VNodeChild;
  first?: boolean;
  setup?: 'repo' | 'team';
  audit?: string;
  assistant?: boolean;
  prepare?: boolean;
  link?: { href: string, label: string };
  ask?: { dev: boolean, text?: string, intent?: string, hint: string, placeholder: string };
  team?: { id: string, name?: string, role?: string, occupied: boolean, status: string }[];
  portfolio?: VNodeChild;
  lanes?: { key: string, title: string, subtitle: string, rows: VNodeChild, total: number, fallback: string, more?: { href: string, label: string } }[];
  metrics?: VNodeChild;
}

function overview(): Home {
  const project = view.project;
  if (!project) return { first: true, preview: isPreview, title: 'Monte ton équipe IA.',
    description: 'Crée un projet, associe ton dépôt et confie une première mission à tes agents.' };
  const home: Home = { title: project.name, description: project.description ?? '', preview: isPreview };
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
  const grouped: Record<string, Run[]> = { decision: [], active: [], delivered: [] };
  for (const goal of goals) grouped[goalState(goal)[0]]?.push(goal);
  const standalone = items('tasks').filter(task => !task.objectiveId);
  const pending = items('inbox').filter(item => item.status === 'pending');
  const board = (key: string, title: string, subtitle: string, fallback: string) => {
    const all = standalone.filter(task => taskState(task)[0] === key);
    // Deliveries pile up: the home page shows the latest, Travaux keeps them all.
    const tasks = key === 'delivered' ? [...all].sort((a, b) => lastChange(b) - lastChange(a)).slice(0, HOME_DELIVERIES) : all;
    const decisions = key === 'decision';
    const proposals = decisions ? pending.map(item => proposalDecisionRow(item)) : '';
    const shown = key === 'delivered' ? [...grouped[key]].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, HOME_DELIVERIES) : grouped[key];
    const goals = goalRows(shown, decisions);
    const rows = [(goals.length ? h('div', { class: 'rows' }, [goals]) : ''), (tasks.length ? taskRows(tasks, decisions) : ''), (proposals.length ? h('div', { class: 'rows' }, [proposals]) : '')];
    const total = grouped[key].length + all.length + (key === 'decision' ? pending.length : 0);
    return { key, title, subtitle, rows: total ? rows : null, total, fallback,
      more: total > shown.length + tasks.length + proposals.length ? link('work', 'Tout voir dans Travaux') : undefined };
  };
  const ready = items('repos').length && items('agents').length >= 2;
  const started = items('runs').length || items('tasks').length || pending.length;
  if (isPreview) home.link = link('work', 'Explorer les travaux');
  else if (ready && !items('runs').length && !items('tasks').length) home.audit = items('repos')[0].id;
  if (ready || isPreview) home.ask = askBox();
  else if (!project.sample) home.setup = items('repos').length ? 'team' : 'repo';
  home.compact = Boolean(started);
  home.recap = recapSection();
  home.portfolio = decisionPortfolio();
  // Before the first mission, three empty lists would only hide what to do next.
  if (started || isPreview) {
    home.lanes = [
      board('decision', 'À décider', 'Les réponses et validations attendues.', 'Aucune décision en attente.'),
      board('active', 'En cours', 'Le travail pris en charge par les agents.', 'L’équipe est disponible.'),
      board('delivered', 'Livré', 'Les missions publiées.', 'Les premières livraisons apparaîtront ici.'),
    ];
    home.metrics = [deliveryMetrics(), weeklyReviewSection()];
  }
  home.team = teamDeck();
  return home;
}
const HOME_DELIVERIES = 5;
const lastChange = (task: Task) => Date.parse(task.events?.at(-1)?.date ?? task.date) || 0;
const recapGroups: [RecapKind, string, string][] = [
  ['blocked', 'mission à débloquer', 'missions à débloquer'],
  ['ready', 'mission prête à valider', 'missions prêtes à valider'],
  ['delivered', 'livraison', 'livraisons'],
];
const RECAP_ROWS = 20;
// What happened on every development project since the previous visit.
function recapSection() {
  if (isPreview || !view.since) return '';
  const entries = recapEntries(view.state!, view.since, taskState, blockedLabels);
  const subtitle = 'Tous tes projets, depuis le ' + dateLabel(view.since);
  if (!entries.length) return h('p', { class: 'quiet recap-empty' }, 'Rien de nouveau depuis ta dernière visite, le ' + dateLabel(view.since) + '.');
  const groups = recapGroups.map(([kind, one, many]) => {
    const found = entries.filter(entry => entry.kind === kind);
    if (!found.length) return null;
    const rows = found.slice(0, RECAP_ROWS).map(entry => h('a', { key: entry.type + entry.id, class: 'data-row interactive', href: '#' + detailRoute(entry.type, entry.id, entry.project.id) }, [
      h('span', { class: 'row-text' }, [h('strong', entry.title), h('small', [entry.project.name, entry.label, dateLabel(entry.date)].join(' · '))]),
      glyph('chevron'),
    ]));
    return h('details', { key: kind, class: 'recap-group recap-' + kind }, [
      h('summary', [h('span', { class: 'lane-count' }, String(found.length)), ' ' + (found.length > 1 ? many : one)]),
      h('div', { class: 'rows' }, rows),
      found.length > RECAP_ROWS ? h('p', { class: 'quiet' }, 'Les ' + RECAP_ROWS + ' plus récentes sont affichées.') : null,
    ]);
  });
  return section('Depuis ta dernière visite', subtitle, h('div', { class: 'recap' }, groups));
}
// What a decision is, what waiting costs and what the person can choose.
const decisionKinds: Record<DecisionEntry['kind'], [string, string, string]> = {
  validation: ['Validation', 'Sans réponse, rien n’avance : le travail reste prêt mais non livré.', 'Valider, demander des corrections ou écarter.'],
  arbitrage: ['Arbitrage', 'Sans réponse, l’agent ne peut pas poursuivre.', 'Répondre à la question ou annuler.'],
  blocage: ['Blocage', 'Sans intervention, la livraison reste à l’arrêt.', 'Relancer, corriger ou annuler.'],
};
const blockedLabels = ['Workflow bloqué', 'Tests bloqués', 'PR fermée', 'Échec'];
// Time spent waiting, in whole days or hours; empty when the date is missing or in the future.
function waitingFor(date: string | undefined, now = Date.now()) {
  const since = Date.parse(date!);
  if (!Number.isFinite(since) || since > now) return '';
  const hours = Math.floor((now - since) / 3_600_000);
  return hours < 1 ? 'depuis moins d’1 h' : hours < 48 ? 'depuis ' + hours + ' h' : 'depuis ' + Math.floor(hours / 24) + ' j';
}
interface DecisionEntry {
  type: 'objectif' | 'mission' | 'proposition';
  id: string;
  project: Project;
  title: string;
  label: string;
  kind: 'validation' | 'arbitrage' | 'blocage';
  context?: string;
  date?: string;
  proposal?: InboxEntry;
}
// Pending decisions of the other projects, once each: private spaces and samples stay out.
function decisionEntries(now = Date.now()) {
  const seen = new Map<string, DecisionEntry>();
  const entries: DecisionEntry[] = [];
  // A duplicate never loses information: the first valid date found is kept.
  const add = (entry: DecisionEntry) => {
    const key = entry.type + ':' + entry.id;
    const known = seen.get(key);
    if (!known) { seen.set(key, entry); entries.push(entry); }
    else if (!Number.isFinite(Date.parse(known.date!)) && Number.isFinite(Date.parse(entry.date!))) known.date = entry.date;
  };
  const visible = view.state!.projects.filter(item => item.id !== view.project!.id && !item.sample && item.type !== 'assistant' && (item.modules ?? ['dev']).includes('dev'));
  for (const other of visible) {
    for (const run of view.state!.runs.filter(run => run.project === other.id && run.objective && !run.confidential)) {
      const [lane, label] = goalState(run);
      if (lane !== 'decision') continue;
      const kind = run.objective.question && run.status === 'done' && !view.state!.tasks.some(task => task.id === run.objective.task) ? 'arbitrage'
        : blockedLabels.includes(label) || run.status === 'failed' ? 'blocage' : 'validation';
      add({ type: 'objectif', id: run.id, project: other, title: run.title, label, kind, context: run.objective.question, date: run.date });
    }
    for (const task of view.state!.tasks.filter(task => task.project === other.id && !task.objectiveId && !task.confidential)) {
      const [lane, label] = taskState(task);
      if (lane !== 'decision') continue;
      const kind = blockedLabels.includes(label) || task.status === 'failed' ? 'blocage' : 'validation';
      add({ type: 'mission', id: task.id, project: other, title: task.title, label, kind,
        context: task.error || task.automatic?.detail || task.review?.comment, date: kind === 'blocage' ? task.blockedSince || task.date : task.date });
    }
    for (const item of view.state!.inbox.filter(item => item.project === other.id && item.status === 'pending' && !item.confidential && (item.module ?? 'dev') !== 'assistant')) {
      add({ type: 'proposition', id: item.id, project: other, title: item.title, label: 'Proposition à examiner', kind: 'validation', date: item.date, proposal: item });
    }
  }
  // Oldest requests first: they are the ones to unblock first.
  return entries.map(entry => ({ ...entry, age: waitingFor(entry.date, now), since: Date.parse(entry.date!) || Infinity }))
    .sort((a, b) => a.since - b.since);
}
function decisionPortfolio() {
  const decisions = decisionEntries().map(entry => {
    const [kindLabel, consequence, choices] = decisionKinds[entry.kind];
    const href = entry.type === 'proposition' ? '#inbox/' + encodeURIComponent(entry.project.id) + '/' + encodeURIComponent(entry.id)
      : '#' + detailRoute(entry.type, entry.id, entry.project.id);
    const row = h('a', { class: 'data-row interactive', href: href }, [
        h('span', { class: 'row-text' }, [
          h('strong', null, [textValue(entry.title)]),
          h('small', null, [
            textValue([kindLabel, entry.project.name, entry.label, entry.age, entry.context?.slice(0, 140)].filter(Boolean).join(' · '))
          ]),
          h('small', null, [textValue(consequence + ' ' + choices)])
        ]),
        glyph('chevron')
      ]);
    return entry.type === 'proposition' ? cancellableRow(row, 'dismiss', entry.id, 'Écarter')
      : cancellableRow(row, entry.type === 'objectif' ? 'goal-cancel' : 'task-cancel', entry.id);
  });
  return decisions.length ? section('À décider sur tes autres projets', '', h('div', { class: 'rows' }, [decisions])) : '';
}
function proposalDecisionRow(item: InboxEntry, other?: Project) {
  const props = other ? { href: '#inbox/' + encodeURIComponent(other.id) } : { 'data-action': 'proposal', 'data-id': item.id };
  const row = h(other ? 'a' : 'button', { class: 'data-row interactive', ...props }, [
    h('span', { class: 'row-text' }, [
      h('strong', item.title),
      h('small', other ? other.name + ' · Proposition à examiner' : 'Proposition à examiner'),
    ]), glyph('chevron'),
  ]);
  return cancellableRow(row, 'dismiss', item.id, 'Écarter');
}
function weeklyReviewSection() {
  const review = view.state!.reviews?.[view.project!.id];
  if (isPreview || view.project!.sample || !review) return '';
  const needs = review.needsAttention || [];
  const attention = needs.length ? h('div', { class: 'rows' }, [
      needs.map((item: Titled) =>
    h('a', { class: 'data-row interactive', href: '#' + detailRoute('mission', item.id, view.project!.id) }, [
        h('span', { class: 'row-text' }, [
          h('strong', null, [textValue(item.title)]),
          h('small', null, ['Demande une intervention'])
        ]),
        glyph('chevron')
      ]))
    ]) : '';
  const subtitle = 'Sept derniers jours comparés aux sept précédents';
  if (!review.enough) return section('Bilan de la semaine', subtitle,
    [
        h('p', { class: 'muted' }, [
        'Données insuffisantes : aucune mission ni aucun objectif sur les deux dernières semaines.'
      ]),
        attention
      ]);
  const sign = (value: number) => value > 0 ? '+' + value : String(value);
  const kinds = [['launched', 'Missions lancées', 'mission'], ['merged', 'Changements intégrés', 'mission'], ['verified', 'Objectifs vérifiés', 'objectif']];
  const links = (items: Titled[] | undefined, kind: string, period: string) => (items || []).map(item => h('small', null, [
      textValue(period),
      ' : ',
      h('a', { href: '#' + detailRoute(kind, item.id, view.project!.id) }, [textValue(item.title)])
    ]));
  const rows = kinds.map(([key, label, kind]) => h('div', { class: 'data-row' }, [
      h('span', { class: 'row-text' }, [
        textValue(label),
        h('small', null, [
          textValue('Semaine précédente : ' + review.previous[key] + ' · ' + sign(review.change[key]))
        ]),
        links(review.current.items?.[key], kind, 'Cette semaine'),
        links(review.previous.items?.[key], kind, 'Semaine précédente')
      ]),
      h('strong', null, [textValue(review.current[key])])
    ]));
  return section('Bilan de la semaine', subtitle, [h('div', { class: 'rows' }, [rows]), attention]);
}
function deliveryMetrics() {
  if (isPreview || view.project!.sample || !view.state!.metrics) return '';
  const metrics = view.state!.metrics[view.project!.id];
  if (!metrics) return '';
  const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  const hours = (metrics?.median || 0) / 3_600_000;
  const values: [string, string | number][] = [
    ['Missions lancées', metrics.launched],
    ['Fusionnées', metrics.merged],
    ['En cours', metrics.inProgress],
    ['Bloquées', metrics.blocked],
    ...(metrics.canceled ? [['Annulées', metrics.canceled] as [string, number]] : []),
    ...(metrics.replaced ? [['Remplacées après fermeture de PR', metrics.replaced] as [string, number]] : []),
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
    h('div', { class: 'rows' }, [
        values.map(([label, value]) => h('div', { class: 'data-row' }, [
        h('span', { class: 'row-text' }, [textValue(label)]),
        h('strong', null, [textValue(value)])
      ]))
      ]),
    button('Actualiser les fusions', 'refresh-deliveries', '', 'secondary'));
}
const postFormats = { post: 'Post LinkedIn', release: 'Note de version', long: 'Newsletter ou billet' };
const postText = (post: Post) => post.final ?? ((post.hooks?.length ? post.hooks[post.hook ?? 0] + '\n\n' : '') + (post.text || ''));
function postCard(post: Post) {
  const review = post.status === 'review';
  const kept = post.status === 'kept';
  const hooks = review && post.hooks?.length && !post.edited ? h('div', { class: 'post-hooks', role: 'group', 'aria-label': 'Accroches' }, [
      post.hooks.map((hook, index) =>
    h('button', { type: 'button', class: 'post-hook', 'data-action': 'post-hook', 'data-id': post.id, 'data-hook': index, 'aria-pressed': ((post.hook ?? 0) === index) }, [textValue(hook)]))
    ]) : '';
  const body = hooks ? post.text : postText(post);
  return h('article', { class: 'panel standalone post-card' }, [
      h('div', { class: 'panel-heading' }, [
        h('div', null, [
          h('h2', null, [textValue(post.title)]),
          h('p', null, [
            textValue(postFormats[post.format]),
            (post.source?.kind === 'delivery' ? ' · livraison « ' + textValue(post.source.title) + ' »' : post.idea ? ' · idée : ' + textValue(post.idea.slice(0, 80)) : ''),
            (post.revision ? ' · Git ' + textValue(post.revision.slice(0, 8)) : ''),
            [...new Set<string>((post.sources?.pages || []).map((url: string) => new URL(url).hostname))].map(host => ' · ' + textValue(host)),
            (post.consulted?.length ? ' · ' + post.consulted.length + (post.consulted.length === 1 ? ' page lue' : ' pages lues') : ''),
            (post.edited ? ' · corrigé' : '')
          ])
        ]),
        (post.status === 'published' ? chip('Publié', 'green') : kept ? chip('Gardé', 'mint') : chip('À relire', 'neutral'))
      ]),
      hooks,
      prose(body),
      visualTools(post),
      (post.warnings?.length ? h('p', { class: 'form-error' }, [
        'Tics d’écriture à revoir : ',
        textValue(post.warnings.map(({ tic, count }: { tic: string; count: number }) => tic + (count > 1 ? ' ×' + count : '')).join(', '))
      ]) : ''),
      (post.url ? h('p', null, [
        h('a', { class: 'text-link', href: post.url, target: '_blank', rel: 'noreferrer' }, ['Voir la publication', glyph('arrow')])
      ]) : ''),
      h('div', { class: 'form-actions wrap' }, [
        button('Copier', 'post-copy', '', 'secondary', post.id),
        (post.format !== 'release' && post.status !== 'published' ? h('a', { class: 'btn secondary', href: 'https://www.linkedin.com/feed/?shareActive=true', target: '_blank', rel: 'noreferrer' }, ['Ouvrir LinkedIn']) : ''),
        (!isPreview ? button('Générer une vidéo animée', 'post-video', 'play', 'secondary', post.id) : ''),
        (!isPreview && !post.campaign ? button('Créer une campagne', 'campaign', '', 'secondary', post.id) : ''),
        (review || kept ? button('Modifier', 'post-edit', 'edit', 'secondary', post.id) : ''),
        (review ? [button('Écarter', 'post-dismiss', '', 'secondary', post.id), button('Garder', 'post-keep', 'check', 'primary', post.id)] : ''),
        (kept && post.format === 'release' ? button('Publier la release GitHub', 'post-release', 'branch', 'primary', post.id) : ''),
        (kept && post.format !== 'release' ? button('Marquer publié', 'post-published', 'check', 'primary', post.id) : '')
      ])
    ]);
}
function brandPanel() {
  if (isPreview) return '';
  const brand = view.project!.brand || {};
  const ready = brandReady(brand);
  // Colors go through SVG attributes: the content policy refuses inline styles.
  const swatch = (color?: string) => h('svg', { class: 'swatch', viewBox: '0 0 28 28', 'aria-hidden': 'true' }, [h('circle', { cx: '14', cy: '14', r: '13', fill: color, stroke: '#d9d5e3' })]);
  return h('section', { class: 'panel standalone brand-panel' }, [
      (ready ? [(brand.logo ? h('img', { src: brand.logo, alt: 'Logo du projet' }) : ''), swatch(brand.background), swatch(brand.accent)] : ''),
      h('span', { class: 'row-text' }, [
        h('strong', null, ['Charte']),
        h('small', null, [
          textValue(!ready ? 'Automatique : déduite de ton site, sinon choisie par l’agent au premier visuel.'
      : brand.mode !== 'auto' ? 'Personnalisée' : brand.origin === 'agent' ? 'Choisie par l’agent' : 'Déduite de ' + brand.origin)
        ])
      ]),
      button(ready ? 'Modifier' : 'Régler la charte', 'brand', 'edit', 'secondary')
    ]);
}
function videoPanel() {
  const videos = view.project!.videos || [];
  if (isPreview || !videos.length) return '';
  const engine = view.state!.videoEngine;
  return [
      h('h2', { class: 'section-title' }, ['Vidéos · ', videos.length]),
      videos.map(video => {
    const { id, status, voice } = video;
    const url = (format: string) => textValue('/api/video?' + new URLSearchParams({ project: view.project!.id, id, format }));
    const done = status === 'ready';
    const progress = engine?.progress?.[id] || 0;
    return h('article', { class: 'panel standalone video-card' }, [
        (done ? h('video', { controls: true, preload: 'metadata', playsinline: '', 'aria-label': video.title, src: url('mp4') }) : ''),
        h('div', null, [
          h('h3', null, [textValue(video.title)]),
          h('p', { class: 'note' }, [
            textValue(dateLabel(video.date)),
            ' · ',
            (engine?.themes?.[video.theme] ? textValue(engine.themes[video.theme]) + ' · ' : ''),
            textValue(engine?.voices[voice] || 'Sans voix'),
            (video.music ? ' · Musique' : '')
          ]),
          (status === 'running' ? [
          h('p', null, ['Montage en cours · ', progress, ' %']),
          h('progress', { max: '100', value: progress }),
          button('Annuler le rendu', 'video-cancel', '', 'secondary', id)
        ]
        : [
            (done ? '' : h('p', { class: 'form-error' }, [textValue(video.error)])),
            h('div', { class: 'page-actions' }, [
            (done ? [
            h('a', { class: 'btn primary', href: url('mp4') + '&download=1', download: true }, ['MP4']),
            h('a', { class: 'btn secondary', href: url('srt') + '&download=1', download: true }, ['Sous-titres SRT'])
          ] : ''),
            button(done ? 'Créer une variante' : 'Reprendre', 'video-edit', 'edit', 'secondary', id),
            button('Supprimer', 'video-remove', '', 'secondary', id)
          ])
          ])
        ])
      ]);
  })
    ];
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
      name, cards: posts.filter(post => post.status === status).map(post => ({ id: post.id, content: postCard(post) })),
    })).filter(group => group.cards.length),
  };
}
const day = 86_400_000;
const googleSteps = ['Dans Google Cloud Console, crée un projet et active les API Gmail et Google Calendar.',
  'Configure l’écran de consentement OAuth (type Externe), puis ajoute ton adresse comme utilisateur de test.',
  'Crée un identifiant « ID client OAuth » de type Application Web, avec l’URI de redirection ci-dessous.',
  'Renseigne ici le Client ID et le secret, puis connecte ton compte.'];
function accountsPage() {
  const { google = {}, accounts = [], connection, confidential = {} } = view.project!;
  return {
    google, steps: googleSteps, error: connection?.error, documents: Boolean(view.project!.documentsEnabled),
    assistant: modulesOf(view.project).includes('assistant') || view.project!.type === 'assistant',
    routines: view.state!.schedules.some(item => item.project === view.project!.id && item.routine),
    privacy: [...(confidential.addresses || []), ...(confidential.domains || []).map((domain: string) => '@' + domain)].join(', '),
    accounts: accounts.map((account: { id: string; email: string; error?: string | null; connected: string }) => {
      const expires = Date.parse(account.connected) + 7 * day;
      return { id: account.id, email: account.email, error: account.error, connected: dateLabel(account.connected),
        expires: !account.error && expires > Date.now() ? dateLabel(new Date(expires).toISOString()) : undefined };
    }),
  };
}
function decisions() {
  const inbox = inboxItems();
  const personal = view.project!.type === 'assistant';
  const work = decisionWork();
  const pending = view.filter === 'pending';
  const rows = inbox.filter(item => item.status === view.filter).map(item => {
    const agent = jobAgent(item.agent);
    const projectName = view.inboxScope === 'project' ? '' : workspaceById(item.project)?.name;
    return {
      id: item.id, project: item.project, title: item.title, avatar: avatar(agent),
      subtitle: [agent?.name || 'Agent', projectName].filter(Boolean).join(' · '),
      href: item.project === view.project!.id ? undefined : '#inbox/' + encodeURIComponent(item.project) + '/' + encodeURIComponent(item.id),
    };
  });
  return {
    rows, batch: Boolean(pending && rows.length && !isPreview), saved: savedProposals(inbox), filter: view.filter,
    choices: [{ status: 'dismissed', label: 'Écarter', glyph: 'close' }, { status: 'accepted', label: 'Retenir', glyph: 'check' }],
    scopes: ([['project', personal ? 'Mon assistant' : 'Projet actif'],
      ...Object.entries(moduleLabels).filter(([key]) => !personal || key !== 'assistant'), ['all', 'Tout afficher']] as [string, string][]),
    scope: personal && view.inboxScope === 'assistant' ? 'project' : view.inboxScope,
    tabs: [['pending', 'À examiner'], ['accepted', 'Retenues'], ['dismissed', 'Écartées']].map(([key, name]) =>
      ({ key, name, count: inbox.filter(item => item.status === key).length })),
    plans: pending && view.inboxScope === 'project' && (work.goals.length || work.tasks.length)
      ? [goalRows(work.goals, true), work.tasks.length ? taskRows(work.tasks, true, false) : null] : null,
  };
}

function inboxRow(item: InboxEntry, title: string, subtitle?: string) {
  const project = workspaceById(item.project);
  const local = item.project === view.project!.id;
  const tag = local ? 'button' : 'a';
  const props = local ? { 'data-action': 'proposal', 'data-id': item.id } :
    { href: '#inbox/' + encodeURIComponent(item.project) + '/' + encodeURIComponent(item.id) };
  return h(tag, { class: 'data-row interactive', ...props }, [avatar(jobAgent(item.agent)),
    h('span', { class: 'row-text' }, [h('strong', title), h('small', [subtitle, view.inboxScope !== 'project' ? project?.name : ''].filter(Boolean).join(' · '))]), glyph('chevron')]);

}

// The request box: one field for a question, an evolution, an issue or a pull request to review.
function askBox() {
  const draft = view.askDrafts.get(view.project!.id);
  const dev = hasDev() && view.project!.type !== 'assistant';
  const hint = dev ? 'Une question ou une issue à rédiger ouvre une discussion, un lien de PR une relecture. ' + (view.project!.objectiveMode === 'draft'
    ? 'Une demande devient un objectif, exécuté jusqu’à une PR brouillon. #42 ou un lien d’issue lance une mission.'
    : 'Une demande ou une issue (#42) est développée par un seul agent, et tu relis avant d’intégrer. Pour un changement sensible (paiement, droits d’accès, données), choisis « Avec l’équipe ».') : 'Ta demande ouvre une discussion avec ' + (view.project!.type === 'assistant' ? 'ton assistante.' : 'l’agent du projet.');
  return { dev, hint, text: draft?.text, intent: draft?.intent || 'auto',
    placeholder: dev ? 'Ex. Afficher « Jour de repos » quand le planning est vide' : view.project!.type === 'assistant'
      ? 'Ex. Qu’est-ce qui m’attend aujourd’hui ?' : 'Ex. Prépare un post pour la prochaine version' };
}

function savedProposals(inbox: InboxEntry[]) {
  const saved = inbox.flatMap(item => (item.issueDrafts || []).filter(draft => draft.status === 'saved')
    .map(draft => inboxRow(item, draft.title, draft.origin)));
  return saved.length ? section('Gardées pour plus tard', '', h('div', { class: 'rows' }, [saved])) : '';
}


export { decisionEntries, waitingFor, accountsPage, communication, decisions, overview, navigationModel, weeklyReviewSection };
