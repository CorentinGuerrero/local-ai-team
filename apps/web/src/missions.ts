import type { IssueDraft, Patch, Run, Task, TestResult } from '../../../packages/core/types.js';
import type { VNodeChild } from 'vue';
import { h } from 'vue';
import { glyph } from './glyph.js';
import { workspaceRoute, deckPanel, deliversLocally } from './ui.js';
import { button, chip, hasDev, modulesOf, dateLabel, quotaNote, empty, textValue, isPreview, items, jobAgent, filesPanel, memoryPanel, memoryUsePanel, prose, route, scriptPanel, runLabels, taskLabels, view } from './ui.js';

type Objective = Record<string, any>;
type Step = { label: string; date: string };
/** One team's result in a comparison. */
interface Variant {
  id: string;
  status: Task['status'];
  selected?: boolean;
  verdict?: 'ready' | 'changes';
  developer?: string;
  developerModel?: string;
  reviewer: string;
  reviewerModel?: string;
  tests: TestResult[];
  diff: { files: number; added: number; removed: number };
  calls: number;
  durationMs: number;
  publication?: Task['publication'];
}

// The first useful line of what stopped the mission, short enough for a list.
function stopReason(task: Task) {
  const text: unknown = task.error || (['blocked', 'error'].includes(task.automatic?.stage) && task.automatic.detail) ||
    (task.status === 'changes' && task.review?.comment);
  const line = typeof text === 'string' ? text.split('\n').map(part => part.trim()).find(Boolean) ?? '' : '';
  return line.length > 160 ? line.slice(0, 159).trimEnd() + '…' : line;
}
const canRestart = (task: Task) => !isPreview && !task.loop && !task.publication && (task.status === 'failed' || (task.status === 'changes' && task.retryTests));

function taskRows(list: Task[], decisions = false, grouped = true) {
  if (!list.length) return empty('changes', 'Aucune mission de code', 'Confie une évolution à deux agents ou ouvre une revue sur une PR existante.');
  const rows = list.map(task => {
    const [label, color] = task.status === 'canceled' ? taskLabels.canceled : mergedTask(task) || task.automatic?.stage === 'merged' ? ['Fusionné', 'green'] :
      taskState(task)[1] === 'PR fermée' ? ['PR fermée', 'peach'] :
      task.loop ? [taskState(task)[1], 'peach'] :
      ['blocked', 'error'].includes(task.automatic?.stage) ? ['À examiner', 'peach'] :
      task.automatic?.stage === 'waiting' ? ['CI et règles GitHub', 'lilac'] : task.publication?.state === 'done' ? ['Publié', 'green'] :
      task.publication?.state === 'sending' ? ['Publication', 'lilac'] :
      task.status === 'changes' && task.retryTests ? ['Tests bloqués', 'peach'] : task.status === 'changes' && task.correctionPause ? ['En pause', 'peach'] : task.status === 'ready' && task.unverified ? [task.direct ? 'À vérifier, sans test' : 'Validée sans test', 'peach'] : taskLabels[task.status];
    const note = decisions ? stopReason(task) : quotaNote(task);
    const row = h('button', { class: 'data-row interactive', 'data-action': 'task-detail', 'data-id': task.id }, [
        h('span', { class: 'tile lilac' }, [glyph(task.kind === 'pull' ? 'branch' : 'changes')]),
        h('span', { class: 'row-text' }, [
          h('strong', null, [textValue(task.title)]),
          h('small', null, [
            textValue([task.automatic ? 'Autonome' : task.issue ? 'Issue GitHub' : task.kind === 'pull' ? 'Revue GitHub' : 'Développement',
        jobAgent(task.developer)?.name, jobAgent(task.reviewer)?.name, loopLabel(task), dateLabel(task.date)].filter(Boolean).join(' · '))
          ]),
          note && h('small', { class: 'row-note' }, [textValue(note)])
        ]),
        chip(label, color),
        glyph('chevron')
      ]);
    return decisions ? cancellableRow(row, 'task-cancel', task.id, 'Annuler', canRestart(task) && button(task.retryTests ? 'Relancer les tests' : 'Relancer', 'task-retry', '', 'secondary', task.id)) : row;
  });
  return grouped ? h('div', { class: 'rows' }, rows) : rows;
}

const mergedTask = (task?: Task) => task?.patches?.length && task.patches.every(patch => task.outcomes?.[patch.id]?.state === 'merged');
const closedPull = (task?: Task) => Object.values<{ state: string }>(task?.outcomes || {}).some(outcome => outcome.state === 'closed');
const activeStatus = (task: Task) => ['building', 'testing', 'reviewing'].includes(task.status);
const projectLimit = () => Math.min(5, view.project!.maxCorrections ?? 5);
const loopLabel = (task: Task) => task.autoFix && task.fixRounds && (task.loop?.limit ?? projectLimit()) ? 'Boucle ' + task.fixRounds + '/' + (task.loop?.limit ?? projectLimit()) : '';
function pausePanel(task: Task) {
  const pause = task.loop?.state !== 'stopped' && task.status === 'changes' && task.correctionPause;
  if (!pause) return '';
  return h('div', { role: 'status' }, [
      h('h3', null, [
        'En pause après ',
        textValue(String(pause.loops)),
        ' boucles : ton intervention est demandée'
      ]),
      h('h4', null, ['Corrections réalisées']),
      h('ul', null, [
        pause.corrections.map((entry: { loop: number; summary: string }) => h('li', null, ['Boucle ', textValue(String(entry.loop)), ' · ', textValue(entry.summary)]))
      ]),
      h('h4', null, ['Problèmes restants']),
      h('ul', null, [pause.remaining.map((text: string) => h('li', null, [textValue(text)]))])
    ]);
}
function taskState(task: Task) {
  if (task.status === 'canceled') return ['archived', 'Annulée'];
  if (mergedTask(task)) return ['delivered', 'Fusionné'];
  if (closedPull(task)) return task.replacedAt ? ['delivered', 'Livraison remplacée'] : ['decision', 'PR fermée'];
  if (task.loop?.state === 'paused') return ['decision', 'En pause · décision attendue'];
  if (task.loop?.state === 'stopped') return ['archived', 'Arrêtée · travail conservé'];
  if (['blocked','error'].includes(task.automatic?.stage)) return ['decision', 'Workflow bloqué'];
  if (task.automatic?.stage === 'waiting') return ['active', 'CI en cours'];
  if (task.publication?.state === 'done') return ['delivered', task.automatic?.stage === 'merged' ? 'Fusionné' : 'Publié'];
  if (task.publication?.state === 'sending') return ['active', 'Publication'];
  if (task.status === 'changes' && task.retryTests) return ['decision', 'Tests bloqués'];
  if (task.status === 'changes' && task.correctionPause) return ['decision', 'En pause'];
  if (task.awaitingReview && activeStatus(task)) return ['active', 'En attente de revue'];
  if (task.status === 'ready' && task.unverified) return ['decision', task.direct ? 'À vérifier, sans test' : 'Validée sans test'];
  return [['ready','failed','changes'].includes(task.status) ? 'decision' : 'active', taskLabels[task.status][0]];
}
function goalState(run: Run) {
  const task = view.state!.tasks.find(item => item.id === run.objective.task && item.project === run.project);
  if (run.objective.canceledAt) return ['archived', 'Annulé'];
  if (run.objective.completedAt) return ['delivered', 'Critère atteint'];
  if (canVerify(run.objective, task)) return ['decision', 'Résultat à vérifier'];
  if (run.objective.criterion && task?.publication?.state === 'done' && !Object.values<{ state: string }>(task.outcomes || {}).some(outcome => outcome.state === 'closed')) {
    return ['active', 'En attente de fusion'];
  }
  if (task) return taskState(task);
  if (run.status === 'done') return ['decision', run.objective.question ? 'Arbitrage demandé' : 'Plan à valider'];
  return [run.status === 'failed' ? 'decision' : 'active', runLabels[run.status][0]];
}
function detailRoute(kind: string, id: string, projectId = view.project!.id) {
  return kind + '/' + encodeURIComponent(projectId) + '/' + encodeURIComponent(id);
}
const canVerify = (goal: Objective, task?: Task) => goal.criterion && !goal.completedAt && !goal.canceledAt && task?.status === 'ready' && task.patches?.length &&
  (mergedTask(task) || task.patches.every(patch => !patch.origin));
function cancellableRow(row: VNodeChild, action: string, id: string, label = 'Annuler', first: VNodeChild = null) {
  return isPreview ? row : h('div', { class: 'decision-row' }, [row, first, button(label, action, '', 'secondary', id)]);
}
function goalRows(goals: Run[], decisions = false) {
  return goals.map(run => {
    const note = decisions ? run.error || run.objective.question : quotaNote(run);
    const row = h('a', { class: 'data-row interactive', href: '#' + detailRoute('objectif', run.id) }, [
        h('span', { class: 'tile mint' }, [glyph('layers')]),
        h('span', { class: 'row-text' }, [
          h('strong', null, [textValue(run.title)]),
          h('small', null, [textValue(jobAgent(run.agent)?.name)]),
          note && h('small', { class: 'row-note' }, [textValue(note)])
        ]),
        chip(goalState(run)[1]),
        glyph('chevron')
      ]);
    return decisions ? cancellableRow(row, 'goal-cancel', run.id) : row;
  });
}
function objectivePage(run: Run) {
  const goal = run.objective;
  const task = items('tasks').find(item => item.id === goal.task);
  const waiting = !isPreview && !task && run.status === 'done' && !goal.canceledAt;
  const planner = jobAgent(run.agent)?.name || 'Le responsable';
  const [stage, label] = goalState(run);
  return {
    id: run.id, title: run.title, label, waiting, cancel: !isPreview && stage === 'decision',
    discussion: goal.discussionId && '#' + workspaceRoute(detailRoute('discussion', goal.discussionId)),
    progress: run.status === 'running' ? planner + ' lit le dépôt et prépare le plan. La page se met à jour toute seule.'
      : run.status === 'queued' ? quotaNote(run) || planner + ' préparera le plan dès que possible.' : '',
    plan: goal.plan && prose(goal.plan), draft: goal.mode === 'draft', question: goal.question, answer: goal.answer,
    task: task && taskRows([task]), replace: !goal.completedAt && !goal.canceledAt && closedPull(task),
    verify: canVerify(goal, task), command: mergedTask(task) && goal.criterionCommand && !goal.criterionCheck,
    check: goal.criterionCheck && [goal.criterionCheck.note, goal.criterionCheck.output].filter(Boolean).join('\n'),
    retry: goal.criterionCheck && mergedTask(task),
    deliveries: (goal.deliveries || []).map((delivery: { date: string; result: string; verification: string; plan: string; task: string }) => ({
      label: dateLabel(delivery.date) + ' · ' + (delivery.result === 'met' ? 'Critère atteint' : delivery.result === 'closed' ? 'PR fermée sans fusion' : 'Suite demandée'),
      result: delivery.verification, plan: prose(delivery.plan), href: '#' + workspaceRoute(detailRoute('mission', delivery.task)),
    })),
    failed: run.status === 'failed', error: run.error, instructions: prose(run.instructions), criterion: goal.criterion,
    team: [run.agent, goal.developer, goal.reviewer].map(id => jobAgent(id)?.name || 'Agent supprimé').join(' → '),
    memory: run.memoryUsed && memoryPanel(run.memoryUsed, 'Mémoire transmise au responsable'),
    lessons: goal.lessons, files: filesPanel(run.files),
  };
}

const discussionDrafts = new Map<string, string>();
const discussionTurns = (id?: string) => items('runs').filter(run => run.discussion?.id === id);
const discussionBusy = (turns: Run[]) => turns.some(turn => ['queued', 'running'].includes(turn.status));
// Issues whose publication choice was unticked, kept across renders.
const intakeDeclined = new Set<string>();
// Offered before publication: hand the issue to the project's workflow, or publish it only.
function intakeField(repoId: string, key?: string) {
  const config = view.project!.autonomy;
  if (!config || !['draft', 'merge'].includes(config.mode) || !config.repos.includes(repoId)) {
    return h('p', { class: 'note' }, ['Non éligible à la prise en charge automatique.']);
  }
  const unassigned = config.issueSource === 'unassigned';
  return [
      h('label', { class: 'check-field' }, [
      h('input', { name: 'intake', type: 'checkbox', 'data-intake': key, checked: !(intakeDeclined.has(key!)) }),
      ' ',
      textValue(unassigned ? 'Confier à l’équipe dès la publication' : 'Confier à l’équipe dès la publication avec le label ' + config.label)
    ]),
      h('p', { class: 'note' }, [
      textValue('Éligible à la prise en charge automatique' +
      (unassigned ? ' si ton compte GitHub a des droits sur le dépôt et que l’issue reste non assignée.' : '.') +
      (config.paused ? ' Le workflow est en pause : la prise en charge attendra sa reprise.' : ''))
    ])
    ];
}

// Issues the agent prepared in a reply: the person publishes each one on GitHub from the thread, or sets it aside.
function discussionIssues(turn: Run) {
  const issues: IssueDraft[] = turn.discussion.issues || [];
  if (!issues.length) return '';
  const issueButton = (label: string, status: string, issue: IssueDraft, style = 'secondary') => h('button', { class: 'btn ' + style, type: 'button', 'data-action': 'discussion-issue', 'data-id': turn.id, 'data-issue': issue.id, 'data-status': status }, [textValue(label)]);
  return issues.map(issue => {
    const repo = items('repos').find(item => item.id === issue.repo);
    const state = ({ draft: chip('À publier'), sending: chip('Publication…'), done: chip('Publiée', 'success'), dismissed: chip('Écartée'), failed: chip('Échec', 'danger') } as Record<string, VNodeChild>)[issue.status!] || '';
    const actions = issue.status === 'done' ? h('a', { class: 'text-link', href: issue.url, target: '_blank', rel: 'noopener' }, ['Voir sur GitHub', glyph('arrow')])
      : issue.status === 'sending' ? ''
      : issue.status === 'dismissed' ? issueButton('Reprendre', 'draft', issue)
      : issue.origin ? [issueButton(issue.status === 'failed' ? 'Réessayer la publication' : 'Publier sur GitHub', 'publish', issue, 'primary'), issueButton('Écarter', 'dismissed', issue)] : '';
    return h('details', { class: 'discussion-issue', open: Boolean(issue.status === 'draft' || issue.status === 'failed') }, [
        h('summary', null, [
          glyph('branch'),
          h('strong', null, ['Issue · ', textValue(issue.title)]),
          ' ',
          [repo?.name || issue.origin].filter(Boolean).map(name => chip(name)),
          state
        ]),
        prose(issue.text),
        (issue.error ? h('p', { class: 'form-error' }, [textValue(issue.error)]) : ''),
        (issue.origin && ['draft', 'failed'].includes(issue.status!) ? intakeField(issue.repo, issue.id) : ''),
        (issue.status === 'done' && issue.intake ? h('p', { class: 'note' }, ['Confiée à la prise en charge automatique.']) : ''),
        (actions ? h('div', { class: 'form-actions' }, [actions]) : '')
      ]);
  });
}

export interface Discussion {
  id: string;
  back: string;
  title: string;
  subtitle: string;
  goal?: string;
  deliver: boolean;
  agent?: string;
  busy: boolean;
  draft: string;
  turns: { id: string, prompt: VNodeChild, reply?: VNodeChild, status: string, retry: boolean, attachments: VNodeChild }[];
}

function discussionPage(first: Run): Discussion {
  const turns = discussionTurns(first.id);
  const agent = jobAgent(first.agent);
  const repo = items('repos').find(item => item.id === first.discussion.repo);
  const goal = items('runs').find(run => run.objective?.discussionId === first.id);
  const busy = discussionBusy(turns);
  const deckId = turns.find(item => item.discussion.deck)?.id;
  const exportSlides = view.project!.documentsEnabled && agent?.capabilities?.includes('documents');
  return {
    id: first.id, back: '#' + workspaceRoute('discussions'), title: first.title,
    subtitle: [agent?.name || 'Agent supprimé', agent?.role, repo?.name || (first.discussion.repo ? 'Dépôt dissocié'
      : view.project!.type === 'assistant' ? 'Mon assistant' : 'Contexte du projet')].filter(Boolean).join(' · '),
    goal: goal && '#' + workspaceRoute(detailRoute('objectif', goal.id)),
    deliver: Boolean(hasDev() && agent && !busy && turns.some(turn => turn.status === 'done')),
    agent: agent?.name, busy, draft: discussionDrafts.get(first.id) || '',
    turns: [...turns].reverse().map(turn => ({
      id: turn.id, prompt: prose(turn.instructions), reply: turn.discussion.reply && prose(turn.discussion.reply),
      status: turn.error || (turn.status === 'queued' ? quotaNote(turn) || 'En attente de l’agent…' : 'Réponse en cours…'),
      retry: Boolean(!turn.discussion.reply && agent && !busy && turn.id === turns[0].id && turn.status === 'failed'),
      attachments: [discussionIssues(turn), deckPanel('run', turn, { auto: turn.id === deckId,
        actions: exportSlides ? button('Créer dans Google Slides', 'discussion-slides', '', 'secondary', turn.id) : '' }), scriptPanel(turn.script), memoryPanel(turn.memoryUsed)],
    })),
  };
}

function comparisonTable(task: Task) {
  const variants: Variant[] | undefined = task.comparisonResults;
  if (!variants?.length) return '';
  const teamMember = (id?: string, model?: string) => [items('agents').find(agent => agent.id === id)?.name || id, model].filter(Boolean).join(' · ');
  const rows: [string, (variant: Variant) => string | number | undefined][] = [
    ['Développeur', variant => teamMember(variant.developer, variant.developerModel)],
    ['Relecteur', variant => teamMember(variant.reviewer, variant.reviewerModel)],
    ['État', variant => variant.selected ? 'Retenue et publiée' : taskLabels[variant.status]?.[0]],
    ['Revue', variant => ({ ready: 'Validée', changes: 'Corrections demandées' })[variant.verdict!]],
    ['Tests', variant => variant.tests.map(test => test.infrastructure ? 'Bloqués' : ({ passed: 'Réussis', failed: 'Échec', skipped: 'Ignorés' })[test.state]).join(', ')],
    ['Diff', ({ diff }) => diff.files + ' fichier(s) · +' + diff.added + ' / −' + diff.removed],
    ['Appels', variant => variant.calls],
    ['Durée', variant => (variant.durationMs / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' s'],
  ];
  return h('div', { class: 'comparison-table' }, [
      h('h3', null, ['Comparaison des équipes']),
      h('p', null, ['Commit de départ ', h('code', null, [textValue(task.comparison!.base.slice(0, 12))])]),
      h('table', null, [
        h('thead', null, [
          h('tr', null, [
            h('th', { scope: 'col' }, ['Résultat']),
            variants.map(variant => h('th', { scope: 'col' }, [
        route(detailRoute('mission', variant.id), variant.id === task.comparison!.original ? 'Équipe d’origine' : 'Seconde équipe')
      ]))
          ])
        ]),
        h('tbody', null, [
          rows.map(([label, value]) => h('tr', null, [
        h('th', { scope: 'row' }, [textValue(label)]),
        variants.map(variant => {
        const cell = value(variant);
        return h('td', null, [textValue(cell === '' ? '—' : cell ?? '—')]);
      })
      ]))
        ])
      ])
    ]);
}

/** The path of a mission, with the time of each step; past attempts stay one click away. */
function steps(task: Task) {
  const events: Step[] = task.events || [];
  if (!events.length) return '';
  const start = Math.max(0, events.findLastIndex(event => event.label === 'Mise en file'));
  const list = (entries: Step[]) => h('ol', { class: 'timeline' }, [
      entries.map(event => h('li', { title: dateLabel(event.date) }, [
      h('strong', null, [textValue(event.label)]),
      h('time', null, [
        textValue(new Date(event.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))
      ])
    ]))
    ]);
  return [list(events.slice(start)), (start ? h('details', null, [h('summary', { class: 'note' }, ['Passages précédents']), list(events.slice(0, start))]) : '')];
}
const changed = (diff: string | undefined, sign: string) => (diff || '').split('\n').filter(line => line.startsWith(sign) && !line.startsWith(sign.repeat(3))).length;
const diffSize = (diff?: string) => ' · +' + changed(diff, '+') + ' −' + changed(diff, '-');
const diffLines = (diff?: string) => (diff || '').split('\n').map(line => {
  const kind = /^(diff |index |\+\+\+|---)/.test(line) ? 'meta' : line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : '';
  return { kind, line };
});
/** How many times the work went back to the developer, and where each blocking point stands. */
function roundTrips(task: Task) {
  if (task.kind !== 'code') return '';
  const total = task.correctionRounds ?? task.fixRounds ?? 0;
  const groups = [['resolved', 'Résolus'], ['persisting', 'Persistants'], ['new', 'Nouveaux']].map(([status, label]) => {
    const points = (task.blockers || []).filter(point => point.status === status);
    return points.length ? [
        h('h4', null, [label, ' (', points.length, ')']),
        h('ul', null, [points.map(point => h('li', null, [textValue(point.text)]))])
      ] : '';
  });
  return h('div', { class: 'round-trips' }, [
      h('p', null, [h('strong', null, ['Allers-retours : ', total])]),
      (task.loop ? h('p', { class: 'note question' }, [
        (task.loop.state === 'paused'
      ? 'La limite d’allers-retours est atteinte et le tech lead bloque encore. Autorise un nouveau cycle, avec ou sans consignes, ou arrête la mission.'
      : 'Mission arrêtée : la proposition n’est pas validée, le travail réalisé est conservé.')
      ]) : ''),
      (groups ? h('details', { open: Boolean(task.loop) }, [h('summary', null, ['Points bloquants']), groups]) : '')
    ]);
}
function taskDetail(task: Task) {
  const { id } = task;
  const label = taskState(task)[1];
  const patches: Patch[] = task.kind === 'pull' ? (task.pull ? [task.pull] : []) : (task.patches || []);
  const links = Object.values<string>(task.publication?.links || {}).filter(url => /^https:\/\/github\.com\//.test(url || ''));
  const peerPublication = task.comparisonResults?.find((variant: Variant) => variant.id !== id)?.publication;
  const canPublish = task.status === 'ready' && !peerPublication && !view.project!.sample && !['done', 'sending'].includes(task.publication?.state);
  const paused = task.status === 'changes' && Boolean(task.correctionPause);
  const retry = !task.loop && !paused && !task.publication && ['failed', 'ready', 'changes'].includes(task.status);
  const looping = task.autoFix && task.fixRounds! > 0 && (task.status === 'queued' || activeStatus(task));
  const retryWorkflow = task.status !== 'canceled' && ['blocked', 'error'].includes(task.automatic?.stage) && view.project!.autonomy?.id === task.automatic?.policy && !view.project!.autonomy?.paused;
  const blocked = task.status === 'failed' || task.status === 'changes' || task.publication?.state === 'failed';
  // A PR the team opened first stays open to corrections and new reviews until it is merged.
  const openPull = !isPreview && task.publication?.early && ['ready', 'changes', 'failed'].includes(task.status) &&
    task.automatic?.stage !== 'merged' && !Object.values<{ state: string }>(task.outcomes || {}).some(outcome => outcome.state === 'merged');
  const tests: NonNullable<Task['tests']> = task.tests?.length ? task.tests : (task.feedback?.tests || []);
  const reviewComment = task.review?.comment || task.feedback?.review;
  const failure = [task.error, ...tests.map(test => test.note || test.output)].join(' ');
  const secrets = task.secretCheck?.state === 'found' && task.status === 'changes' ? task.secretCheck.findings : [];
  const dependencies = task.dependencyCheck?.state === 'found' && task.status === 'changes' ? task.dependencyCheck.findings : [];
  const { checked = 0, notes = [], unverified = [] } = task.dependencyCheck?.state !== 'failed' && task.dependencyCheck || {};
  const recovery = task.dependencyCheck?.state === 'failed'
    ? 'Le contrôle des dépendances n’a pas abouti. Vérifie la connexion, puis relance les tests sur ce patch.'
    : task.retryTests
    ? 'Le patch a passé la revue. Corrige la configuration ou choisis les tests sur cette machine, puis relance les tests sur ce patch.'
    : /docker|podman|conteneur|image/i.test(failure)
    ? 'Vérifie le moteur et l’image configurée dans Dépôts, puis relance la mission.'
    : /modèle|model|cli|ollama/i.test(failure) ? 'Vérifie le moteur et le modèle de l’agent avant de relancer.'
    : task.publication ? 'Les liens déjà publiés sont conservés. Reprends la publication depuis cette page.'
    : 'Consulte les résultats et la revue disponibles ci-dessous avant de relancer la mission.';
  const actions: { label: string, action: string, glyph: string, style: string, announce?: string }[] = [];
  const add = (label: string, action: string, glyph: string, style: string) => actions.push({ label, action, glyph, style });
  if (!isPreview && paused && !task.loop) add('Continuer', 'task-continue', 'play', 'primary');
  if (!isPreview && !task.objectiveId && !task.loop && (taskState(task)[0] === 'decision' || looping)) add(looping ? 'Arrêter la mission' : 'Annuler la mission', 'task-cancel', '', 'secondary');
  if (!isPreview && task.kind === 'code' && modulesOf(view.project).includes('communication')) {
    actions.push({ label: task.announced ? 'Annonce préparée' : task.announce ? 'Ne plus annoncer' : 'À annoncer',
      action: 'task-announce', glyph: '', style: 'secondary', announce: task.announce ? 'off' : 'on' });
  }
  if (retry) add(task.retryTests ? 'Relancer les tests' : task.status === 'changes' ? 'Renvoyer au développeur' : 'Relancer', 'task-retry', 'play', 'secondary');
  if (!isPreview && secrets.length && (!task.publication || task.publication.early)) add('Ce ne sont pas des secrets', 'task-allow-secrets', 'check', 'secondary');
  if (!isPreview && dependencies.length && (!task.publication || task.publication.early)) add('Accepter ces dépendances', 'task-allow-dependencies', 'check', 'secondary');
  if (!isPreview && task.canCompare) add('Comparer avec une autre équipe', 'task-compare', 'users', 'secondary');
  if (retryWorkflow) add('Revérifier le workflow', 'workflow-retry', 'clock', 'secondary');
  if (!isPreview && task.loop) add(projectLimit() ? 'Continuer pour ' + projectLimit() + (projectLimit() === 1 ? ' boucle' : ' boucles') : 'Corriger une fois', 'task-new-cycle', 'play', 'primary');
  if (!isPreview && task.loop?.state === 'paused') add('Arrêter et conserver le travail', 'task-stop', '', 'secondary');
  if (openPull && !task.loop && (task.review || task.feedback?.verdict)) add('Traiter les remarques du TL', 'task-address-review', 'edit', 'secondary');
  if (openPull && [...(task.tests || []), ...(task.feedback?.tests || [])].some((test: { sha?: string }) => test.sha === task.publication?.sha)) add('Redemander une revue', 'task-request-review', 'check', 'secondary');
  if (!isPreview && task.direct && task.status === 'ready' && !task.publication) add('Demander une revue', 'task-review-direct', 'users', 'secondary');
  if (canPublish) add(task.publication ? 'Reprendre la publication' : deliversLocally(task) ? 'Intégrer dans le dépôt' : 'Préparer la publication', 'task-publish', 'check', 'primary');
  const worker = ({ building: task.developer, testing: task.developer, reviewing: task.reviewer } as Partial<Record<Task['status'], string>>)[task.status];
  const doing = ({ building: 'développe', testing: 'attend le résultat des tests', reviewing: 'relit les changements' } as Partial<Record<Task['status'], string>>)[task.status];
  return {
    id, title: task.title, actions, sample: view.project!.sample,
    subtitle: [label, 'Passage ' + (task.attempt ?? 1), loopLabel(task), task.developerModelUsed, task.reviewerModelUsed].filter(Boolean).join(' · '),
    objective: task.objectiveId && '#' + workspaceRoute(detailRoute('objectif', task.objectiveId)),
    timeline: steps(task), progress: doing && (jobAgent(worker)?.name || 'L’équipe') + ' ' + doing + '. La page se met à jour toute seule.',
    direct: task.direct && task.status === 'ready' && !task.publication, pause: pausePanel(task), unverified: task.status === 'ready' && task.unverified && !isPreview,
    repo: task.repos?.[0], error: task.error, secrets, dependencies, recovery: blocked && !secrets.length && !dependencies.length && recovery, developer: task.developer,
    queued: task.status === 'queued' && (quotaNote(task) || 'La mission démarrera quand les agents affectés seront disponibles.'),
    resume: task.status === 'queued' && task.waiting && !task.waiting.daily && !isPreview && task.waiting.engine,
    detail: task.automatic?.detail, corrections: roundTrips(task), summary: task.summary && prose(task.summary),
    testTitle: task.tests?.length ? 'Tests' : 'Tests du passage précédent',
    tests: tests.map(test => ({
      label: test.source === 'dependencies' ? test.repo + ' · Dépendances · ' + (test.infrastructure ? 'Contrôle inachevé' : test.state === 'skipped' ? 'Tests non lancés' : 'À corriger') : test.source === 'secrets' ? test.repo + ' · Recherche de secrets · ' + (test.infrastructure ? 'Inachevée' : 'À corriger') : test.repo + ' · ' + (test.infrastructure ? 'Bloqués' : { passed: 'Réussis', failed: 'Échec', skipped: 'À configurer' }[test.state]) +
        (test.state !== 'skipped' ? ' · ' + (test.mode === 'local' ? 'Sur cette machine' : 'Conteneur') : ''),
      output: [test.command, test.note, test.output].filter(Boolean).join('\n\n'),
    })),
    packages: checked && !dependencies.length ? 'Dépendances ajoutées ou modifiées : ' + checked + (checked > 1 ? ' contrôlées' : ' contrôlée') + ', aucune faille grave connue.' : '',
    packageNotes: notes,
    unchecked: unverified.length ? 'Dépendances non contrôlées : ' + unverified.slice(0, 12).join(', ') + (unverified.length > 12 ? ' et ' + (unverified.length - 12) + ' autres' : '') + '.' : '',
    secretsClean: task.secretCheck?.state === 'clean', reviewTitle: task.review ? 'Revue du tech lead' : 'Revue du passage précédent',
    review: reviewComment && prose(reviewComment), comments: task.review?.comments || [],
    comparison: comparisonTable(task),
    memoryUse: task.review ? memoryUsePanel(task.memoryUse, task.memoryUsed?.lessons?.length) : memoryUsePanel(task.memoryUse),
    memory: memoryPanel(task.memoryUsed, 'Mémoire transmise aux agents'),
    patches: patches.map(patch => ({
      open: canPublish && (patch.diff || '').length < 6000,
      label: 'Modifications · ' + patch.name + (patch.branch ? ' · branche visée ' + patch.branch : '') + diffSize(patch.diff),
      lines: diffLines(patch.diff),
      href: !view.project!.sample && task.kind === 'code' && id && patch.id && patch.sha
        ? '/api/patch?' + new URLSearchParams({ task: id, repo: patch.id, sha: patch.sha }) : undefined,
    })),
    links,
  };
}

export { cancellableRow, detailRoute, discussionDrafts, discussionPage, discussionTurns, goalRows, goalState, intakeDeclined, intakeField, objectivePage, taskDetail, taskRows, taskState };
