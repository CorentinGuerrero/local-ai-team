import { workspaceRoute, deckPanel, deliversLocally } from './ui.js';
import { button, chip, hasDev, modulesOf, dateLabel, quotaNote, empty, esc, icon, isPreview, items, jobAgent, filesPanel, memoryPanel, prose, route, scriptPanel, runLabels, taskLabels, view } from './ui.js';

function taskRows(list, decisions = false) {
  if (!list.length) return empty('changes', 'Aucune mission de code', 'Confie une évolution à deux agents ou ouvre une revue sur une PR existante.');
  return '<div class="rows">' + list.map(task => {
    const [label, color] = task.status === 'canceled' ? taskLabels.canceled : mergedTask(task) || task.automatic?.stage === 'merged' ? ['Fusionné', 'green'] :
      taskState(task)[1] === 'PR fermée' ? ['PR fermée', 'peach'] :
      task.loop ? [taskState(task)[1], 'peach'] :
      ['blocked', 'error'].includes(task.automatic?.stage) ? ['À examiner', 'peach'] :
      task.automatic?.stage === 'waiting' ? ['CI et règles GitHub', 'lilac'] : task.publication?.state === 'done' ? ['Publié', 'green'] :
      task.publication?.state === 'sending' ? ['Publication', 'lilac'] :
      task.status === 'changes' && task.retryTests ? ['Tests bloqués', 'peach'] : task.status === 'changes' && task.correctionPause ? ['En pause', 'peach'] : task.status === 'ready' && task.unverified ? ['Validée sans test', 'peach'] : taskLabels[task.status];
    const row = '<button class="data-row interactive" data-action="task-detail" data-id="' + esc(task.id) + '"><span class="tile lilac">' +
      icon(task.kind === 'pull' ? 'branch' : 'changes') + '</span><span class="row-text"><strong>' + esc(task.title) +
      '</strong><small>' + esc([task.automatic ? 'Autonome' : task.issue ? 'Issue GitHub' : task.kind === 'pull' ? 'Revue GitHub' : 'Développement',
        jobAgent(task.developer)?.name, jobAgent(task.reviewer)?.name, loopLabel(task), dateLabel(task.date)].filter(Boolean).join(' · ')) +
      '</small></span>' + chip(label, color) + icon('chevron') + '</button>';
    return decisions ? cancellableRow(row, 'task-cancel', task.id) : row;
  }).join('') + '</div>';
}

const mergedTask = task => task?.patches?.length && task.patches.every(patch => task.outcomes?.[patch.id]?.state === 'merged');
const closedPull = task => Object.values<{ state: string }>(task?.outcomes || {}).some(outcome => outcome.state === 'closed');
const activeStatus = task => ['building', 'testing', 'reviewing'].includes(task.status);
const projectLimit = () => Math.min(5, view.project.maxCorrections ?? 5);
const loopLabel = task => task.autoFix && task.fixRounds && (task.loop?.limit ?? projectLimit()) ? 'Boucle ' + task.fixRounds + '/' + (task.loop?.limit ?? projectLimit()) : '';
function pausePanel(task) {
  const pause = task.loop?.state !== 'stopped' && task.status === 'changes' && task.correctionPause;
  if (!pause) return '';
  return '<div role="status"><h3>En pause après ' + esc(String(pause.loops)) + ' boucles : ton intervention est demandée</h3>' +
    '<h4>Corrections réalisées</h4><ul>' + pause.corrections.map(entry => '<li>Boucle ' + esc(String(entry.loop)) + ' · ' + esc(entry.summary) + '</li>').join('') + '</ul>' +
    '<h4>Problèmes restants</h4><ul>' + pause.remaining.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul></div>';
}
function taskState(task) {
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
  if (task.status === 'ready' && task.unverified) return ['decision', 'Validée sans test'];
  return [['ready','failed','changes'].includes(task.status) ? 'decision' : 'active', taskLabels[task.status][0]];
}
function goalState(run) {
  const task = view.state.tasks.find(item => item.id === run.objective.task && item.project === run.project);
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
function detailRoute(kind, id, projectId = view.project.id) {
  return kind + '/' + encodeURIComponent(projectId) + '/' + encodeURIComponent(id);
}
const canVerify = (goal, task) => goal.criterion && !goal.completedAt && !goal.canceledAt && task?.status === 'ready' && task.patches?.length &&
  (mergedTask(task) || task.patches.every(patch => !patch.origin));
function cancellableRow(row, action, id, label = 'Annuler') {
  return isPreview ? row : '<div class="decision-row">' + row + button(label, action, '', 'secondary', id) + '</div>';
}
function goalRows(goals, decisions = false) {
  return goals.map(run => {
    const row = '<a class="data-row interactive" href="#' + detailRoute('objectif', run.id) + '"><span class="tile mint">' +
    icon('layers') + '</span><span class="row-text"><strong>' + esc(run.title) + '</strong><small>' + esc(jobAgent(run.agent)?.name) +
    '</small></span>' + chip(goalState(run)[1]) + icon('chevron') + '</a>';
    return decisions ? cancellableRow(row, 'goal-cancel', run.id) : row;
  }).join('');
}
function objectivePage(run) {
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
    deliveries: (goal.deliveries || []).map(delivery => ({
      label: dateLabel(delivery.date) + ' · ' + (delivery.result === 'met' ? 'Critère atteint' : delivery.result === 'closed' ? 'PR fermée sans fusion' : 'Suite demandée'),
      result: delivery.verification, plan: prose(delivery.plan), href: '#' + workspaceRoute(detailRoute('mission', delivery.task)),
    })),
    failed: run.status === 'failed', error: run.error, instructions: prose(run.instructions), criterion: goal.criterion,
    team: [run.agent, goal.developer, goal.reviewer].map(id => jobAgent(id)?.name || 'Agent supprimé').join(' → '),
    memory: run.memoryUsed && memoryPanel(run.memoryUsed, 'Mémoire transmise au responsable'),
    lessons: goal.lessons, files: filesPanel(run.files),
  };
}

const discussionDrafts = new Map();
const discussionTurns = id => items('runs').filter(run => run.discussion?.id === id);
const discussionBusy = turns => turns.some(turn => ['queued', 'running'].includes(turn.status));
// Issues whose publication choice was unticked, kept across renders.
const intakeDeclined = new Set();
// Offered before publication: hand the issue to the project's workflow, or publish it only.
function intakeField(repoId, key) {
  const config = view.project.autonomy;
  if (!['draft', 'merge'].includes(config?.mode) || !config.repos.includes(repoId)) {
    return '<p class="note">Non éligible à la prise en charge automatique.</p>';
  }
  const unassigned = config.issueSource === 'unassigned';
  return '<label class="check-field"><input name="intake" type="checkbox" data-intake="' + esc(key) + '"' + (intakeDeclined.has(key) ? '' : ' checked') + '> ' +
    esc(unassigned ? 'Confier à l’équipe dès la publication' : 'Confier à l’équipe dès la publication avec le label ' + config.label) + '</label>' +
    '<p class="note">' + esc('Éligible à la prise en charge automatique' +
      (unassigned ? ' si ton compte GitHub a des droits sur le dépôt et que l’issue reste non assignée.' : '.') +
      (config.paused ? ' Le workflow est en pause : la prise en charge attendra sa reprise.' : '')) + '</p>';
}

// Issues the agent prepared in a reply: the person publishes each one on GitHub from the thread, or sets it aside.
function discussionIssues(turn) {
  const issues = turn.discussion.issues || [];
  if (!issues.length) return '';
  const issueButton = (label, status, issue, style = 'secondary') => '<button class="btn ' + style + '" type="button" data-action="discussion-issue" data-id="' +
    esc(turn.id) + '" data-issue="' + esc(issue.id) + '" data-status="' + status + '">' + esc(label) + '</button>';
  return issues.map(issue => {
    const repo = items('repos').find(item => item.id === issue.repo);
    const state = { draft: chip('À publier'), sending: chip('Publication…'), done: chip('Publiée', 'success'), dismissed: chip('Écartée'), failed: chip('Échec', 'danger') }[issue.status] || '';
    const actions = issue.status === 'done' ? '<a class="text-link" href="' + esc(issue.url) + '" target="_blank" rel="noopener">Voir sur GitHub' + icon('arrow') + '</a>'
      : issue.status === 'sending' ? ''
      : issue.status === 'dismissed' ? issueButton('Reprendre', 'draft', issue)
      : issue.origin ? issueButton(issue.status === 'failed' ? 'Réessayer la publication' : 'Publier sur GitHub', 'publish', issue, 'primary') + issueButton('Écarter', 'dismissed', issue) : '';
    return '<details class="discussion-issue"' + (issue.status === 'draft' || issue.status === 'failed' ? ' open' : '') + '><summary>' + icon('branch') + '<strong>Issue · ' + esc(issue.title) + '</strong> ' +
      [repo?.name || issue.origin].filter(Boolean).map(name => chip(name)).join('') + state + '</summary>' + prose(issue.text) +
      (issue.error ? '<p class="form-error">' + esc(issue.error) + '</p>' : '') +
      (issue.origin && ['draft', 'failed'].includes(issue.status) ? intakeField(issue.repo, issue.id) : '') +
      (issue.status === 'done' && issue.intake ? '<p class="note">Confiée à la prise en charge automatique.</p>' : '') + (actions ? '<div class="form-actions">' + actions + '</div>' : '') + '</details>';
  }).join('');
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
  turns: { id: string, prompt: string, reply?: string, status: string, retry: boolean, attachments: string }[];
}

function discussionPage(first): Discussion {
  const turns = discussionTurns(first.id);
  const agent = jobAgent(first.agent);
  const repo = items('repos').find(item => item.id === first.discussion.repo);
  const goal = items('runs').find(run => run.objective?.discussionId === first.id);
  const busy = discussionBusy(turns);
  const deckId = turns.find(item => item.discussion.deck)?.id;
  const exportSlides = view.project.documentsEnabled && agent?.capabilities?.includes('documents');
  return {
    id: first.id, back: '#' + workspaceRoute('discussions'), title: first.title,
    subtitle: [agent?.name || 'Agent supprimé', agent?.role, repo?.name || (first.discussion.repo ? 'Dépôt dissocié'
      : view.project.type === 'assistant' ? 'Mon assistant' : 'Contexte du projet')].filter(Boolean).join(' · '),
    goal: goal && '#' + workspaceRoute(detailRoute('objectif', goal.id)),
    deliver: Boolean(hasDev() && agent && !busy && turns.some(turn => turn.status === 'done')),
    agent: agent?.name, busy, draft: discussionDrafts.get(first.id) || '',
    turns: [...turns].reverse().map(turn => ({
      id: turn.id, prompt: prose(turn.instructions), reply: turn.discussion.reply && prose(turn.discussion.reply),
      status: turn.error || (turn.status === 'queued' ? quotaNote(turn) || 'En attente de l’agent…' : 'Réponse en cours…'),
      retry: Boolean(!turn.discussion.reply && agent && !busy && turn.id === turns[0].id && turn.status === 'failed'),
      attachments: discussionIssues(turn) + deckPanel('run', turn, { auto: turn.id === deckId,
        actions: exportSlides ? button('Créer dans Google Slides', 'discussion-slides', '', 'secondary', turn.id) : '' }) +
        scriptPanel(turn.script) + memoryPanel(turn.memoryUsed),
    })),
  };
}

function comparisonTable(task) {
  const variants = task.comparisonResults;
  if (!variants?.length) return '';
  const teamMember = (id, model) => [items('agents').find(agent => agent.id === id)?.name || id, model].filter(Boolean).join(' · ');
  const rows: [string, (variant) => string | number][] = [
    ['Développeur', variant => teamMember(variant.developer, variant.developerModel)],
    ['Relecteur', variant => teamMember(variant.reviewer, variant.reviewerModel)],
    ['État', variant => variant.selected ? 'Retenue et publiée' : taskLabels[variant.status]?.[0]],
    ['Revue', variant => ({ ready: 'Validée', changes: 'Corrections demandées' })[variant.verdict]],
    ['Tests', variant => variant.tests.map(test => test.infrastructure ? 'Bloqués' : ({ passed: 'Réussis', failed: 'Échec', skipped: 'Ignorés' })[test.state]).join(', ')],
    ['Diff', ({ diff }) => diff.files + ' fichier(s) · +' + diff.added + ' / −' + diff.removed],
    ['Appels', variant => variant.calls],
    ['Durée', variant => (variant.durationMs / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' s'],
  ];
  return '<div class="comparison-table"><h3>Comparaison des équipes</h3><p>Commit de départ <code>' + esc(task.comparison.base.slice(0, 12)) +
    '</code></p><table><thead><tr><th scope="col">Résultat</th>' + variants.map(variant => '<th scope="col">' +
      route(detailRoute('mission', variant.id), variant.id === task.comparison.original ? 'Équipe d’origine' : 'Seconde équipe') + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(([label, value]) => '<tr><th scope="row">' + esc(label) + '</th>' +
      variants.map(variant => {
        const cell = value(variant);
        return '<td>' + esc(cell === '' ? '—' : cell ?? '—') + '</td>';
      }).join('') + '</tr>').join('') +
    '</tbody></table></div>';
}

/** The path of a mission, with the time of each step; past attempts stay one click away. */
function steps(task) {
  const events = task.events || [];
  if (!events.length) return '';
  const start = Math.max(0, events.findLastIndex(event => event.label === 'Mise en file'));
  const list = entries => '<ol class="timeline">' + entries.map(event => '<li title="' + esc(dateLabel(event.date)) + '"><strong>' + esc(event.label) + '</strong><time>' +
    esc(new Date(event.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })) + '</time></li>').join('') + '</ol>';
  return list(events.slice(start)) + (start ? '<details><summary class="note">Passages précédents</summary>' + list(events.slice(0, start)) + '</details>' : '');
}
const changed = (diff, sign) => (diff || '').split('\n').filter(line => line.startsWith(sign) && !line.startsWith(sign.repeat(3))).length;
const diffSize = diff => ' · +' + changed(diff, '+') + ' −' + changed(diff, '-');
const diffLines = diff => (diff || '').split('\n').map(line => {
  const kind = /^(diff |index |\+\+\+|---)/.test(line) ? 'meta' : line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : '';
  return { kind, line };
});
/** How many times the work went back to the developer, and where each blocking point stands. */
function roundTrips(task) {
  if (task.kind !== 'code') return '';
  const total = task.correctionRounds ?? task.fixRounds ?? 0;
  const groups = [['resolved', 'Résolus'], ['persisting', 'Persistants'], ['new', 'Nouveaux']].map(([status, label]) => {
    const points = (task.blockers || []).filter(point => point.status === status);
    return points.length ? '<h4>' + label + ' (' + points.length + ')</h4><ul>' + points.map(point => '<li>' + esc(point.text) + '</li>').join('') + '</ul>' : '';
  }).join('');
  return '<div class="round-trips"><p><strong>Allers-retours : ' + total + '</strong>' +
    '</p>' +
    (task.loop ? '<p class="note question">' + (task.loop.state === 'paused'
      ? 'La limite d’allers-retours est atteinte et le tech lead bloque encore. Autorise un nouveau cycle, avec ou sans consignes, ou arrête la mission.'
      : 'Mission arrêtée : la proposition n’est pas validée, le travail réalisé est conservé.') + '</p>' : '') +
    (groups ? '<details' + (task.loop ? ' open' : '') + '><summary>Points bloquants</summary>' + groups + '</details>' : '') + '</div>';
}
function taskDetail(task) {
  const { id } = task;
  const label = taskState(task)[1];
  const patches = task.kind === 'pull' ? (task.pull ? [task.pull] : []) : (task.patches || []);
  const links = Object.values<string>(task.publication?.links || {}).filter(url => /^https:\/\/github\.com\//.test(url || ''));
  const peerPublication = task.comparisonResults?.find(variant => variant.id !== id)?.publication;
  const canPublish = task.status === 'ready' && !peerPublication && !view.project.sample && !['done', 'sending'].includes(task.publication?.state);
  const paused = task.status === 'changes' && Boolean(task.correctionPause);
  const retry = !task.loop && !paused && !task.publication && ['failed', 'ready', 'changes'].includes(task.status);
  const looping = task.autoFix && task.fixRounds > 0 && (task.status === 'queued' || activeStatus(task));
  const retryWorkflow = task.status !== 'canceled' && ['blocked', 'error'].includes(task.automatic?.stage) && view.project.autonomy?.id === task.automatic?.policy && !view.project.autonomy?.paused;
  const blocked = task.status === 'failed' || task.status === 'changes' || task.publication?.state === 'failed';
  // A PR the team opened first stays open to corrections and new reviews until it is merged.
  const openPull = !isPreview && task.publication?.early && ['ready', 'changes', 'failed'].includes(task.status) &&
    task.automatic?.stage !== 'merged' && !Object.values<{ state: string }>(task.outcomes || {}).some(outcome => outcome.state === 'merged');
  const tests = task.tests?.length ? task.tests : (task.feedback?.tests || []);
  const reviewComment = task.review?.comment || task.feedback?.review;
  const failure = [task.error, ...tests.map(test => test.note || test.output)].join(' ');
  const recovery = task.retryTests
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
  if (!isPreview && task.canCompare) add('Comparer avec une autre équipe', 'task-compare', 'users', 'secondary');
  if (retryWorkflow) add('Revérifier le workflow', 'workflow-retry', 'clock', 'secondary');
  if (!isPreview && task.loop) add(projectLimit() ? 'Continuer pour ' + projectLimit() + (projectLimit() === 1 ? ' boucle' : ' boucles') : 'Corriger une fois', 'task-new-cycle', 'play', 'primary');
  if (!isPreview && task.loop?.state === 'paused') add('Arrêter et conserver le travail', 'task-stop', '', 'secondary');
  if (openPull && !task.loop && (task.review || task.feedback?.verdict)) add('Traiter les remarques du TL', 'task-address-review', 'edit', 'secondary');
  if (openPull && [...(task.tests || []), ...(task.feedback?.tests || [])].some(test => test.sha === task.publication?.sha)) add('Redemander une revue', 'task-request-review', 'check', 'secondary');
  if (canPublish) add(task.publication ? 'Reprendre la publication' : deliversLocally(task) ? 'Intégrer dans le dépôt' : 'Préparer la publication', 'task-publish', 'check', 'primary');
  const worker = { building: task.developer, testing: task.developer, reviewing: task.reviewer }[task.status];
  const doing = { building: 'développe', testing: 'attend le résultat des tests', reviewing: 'relit les changements' }[task.status];
  return {
    id, title: task.title, actions, sample: view.project.sample,
    subtitle: [label, 'Passage ' + (task.attempt ?? 1), loopLabel(task), task.developerModelUsed, task.reviewerModelUsed].filter(Boolean).join(' · '),
    objective: task.objectiveId && '#' + workspaceRoute(detailRoute('objectif', task.objectiveId)),
    timeline: steps(task), progress: doing && (jobAgent(worker)?.name || 'L’équipe') + ' ' + doing + '. La page se met à jour toute seule.',
    pause: pausePanel(task), unverified: task.status === 'ready' && task.unverified && !isPreview,
    repo: task.repos?.[0], error: task.error, recovery: blocked && recovery, developer: task.developer,
    queued: task.status === 'queued' && (quotaNote(task) || 'La mission démarrera quand les agents affectés seront disponibles.'),
    resume: task.status === 'queued' && task.waiting && !task.waiting.daily && !isPreview && task.waiting.engine,
    detail: task.automatic?.detail, corrections: roundTrips(task), summary: task.summary && prose(task.summary),
    testTitle: task.tests?.length ? 'Tests' : 'Tests du passage précédent',
    tests: tests.map(test => ({
      label: test.repo + ' · ' + (test.infrastructure ? 'Bloqués' : { passed: 'Réussis', failed: 'Échec', skipped: 'À configurer' }[test.state]) +
        (test.state !== 'skipped' ? ' · ' + (test.mode === 'local' ? 'Sur cette machine' : 'Conteneur') : ''),
      output: [test.command, test.note, test.output].filter(Boolean).join('\n\n'),
    })),
    reviewTitle: task.review ? 'Revue du tech lead' : 'Revue du passage précédent',
    review: reviewComment && prose(reviewComment), comments: task.review?.comments || [],
    comparison: comparisonTable(task), memory: memoryPanel(task.memoryUsed, 'Mémoire transmise aux agents'),
    patches: patches.map(patch => ({
      open: canPublish && (patch.diff || '').length < 6000,
      label: 'Modifications · ' + patch.name + (patch.branch ? ' · branche visée ' + patch.branch : '') + diffSize(patch.diff),
      lines: diffLines(patch.diff),
      href: !view.project.sample && task.kind === 'code' && '/api/patch?' + new URLSearchParams({ task: id, repo: patch.id, sha: patch.sha }),
    })),
    links,
  };
}

export { cancellableRow, detailRoute, discussionDrafts, discussionPage, discussionTurns, goalRows, goalState, intakeDeclined, intakeField, objectivePage, taskDetail, taskRows, taskState };