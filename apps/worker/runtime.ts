import type { Assistant } from '../../packages/assistant/assistant.js';
import type { ActionContext, ActionHandler, ActionInput, Agent, InboxEntry, Project, Repo, Run, Services, State, Task } from '../../packages/core/types.js';
import { asError, errorMessage } from '../../packages/core/errors.js';
import { createQueue } from './queue.js';
import { scheduleSlot, localStamp } from './schedule.js';
import { createReads, acceptsHost, responseHeaders, refusal } from '../api/reads.js';
import { createVideos } from '../../packages/communication/video.js';
import { createCapabilities } from '../../packages/capabilities/index.js';
import { createAssistant } from '../../packages/assistant/assistant.js';
import { createReviewQueue } from '../../packages/development/review-queue.js';
import { skillCatalog } from '../../packages/agents/skills.js';
import { welcomeActions } from './src/actions/welcome.js';
import { documentActions } from './src/actions/documents.js';
import { assistantActions } from './src/actions/assistant.js';
import { createCommunication } from '../../packages/communication/communication.js';
import { communicationActions } from './src/actions/communication.js';
import { allowed, catalog, assistantId, hasDev, isAssistant, moduleEnabled } from '../../packages/core/project-modules.js';
import { withLog } from '../../packages/core/log.js';
import { dailyBlock, dailyCallLimit, engineStatus, quotaBlock, usageSummary, withUsage } from '../../packages/core/usage.js';
import { produce } from '../../packages/core/draft.js';
import { splitHistory } from '../../packages/core/history.js';
import { askActions } from './src/actions/ask.js';
import { setupActions } from './src/actions/setup.js';
import { projectsActions } from './src/actions/projects.js';
import { agentsActions } from './src/actions/agents.js';
import { analysesActions } from './src/actions/analyses.js';
import { missionsActions } from './src/actions/missions.js';
import { automationActions } from './src/actions/automation.js';
import { memoryActions } from './src/actions/memory.js';
import { createAutomation } from '../../packages/development/automation.js';
import { comparisonDiff, createMissions } from '../../packages/development/missions.js';
import { activeLesson, createProjectMemory, formatSharedMemory, lessonDuplicates, lessonOutcomes, proposeRecurringLessons, rememberReview } from '../../packages/core/project-memory.js';
import { createObjectives } from '../../packages/development/objectives.js';
import { createAnalysisRuns } from '../../packages/agents/analysis-runs.js';
import { createNotifier } from '../../packages/core/notify.js';
import { keepAwake } from '../../packages/core/process.js';
import { createStreams } from '../api/events.js';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStateStore } from '../../packages/database/storage.js';
import { createMemory } from '../../packages/core/memory.js';
import { deliveryBlocked, deliveryMetrics, isMerged, taskSummary, weeklyReview } from '../../packages/development/delivery.js';
import { pruneRevisions } from '../../packages/development/git.js';
import { createAuth } from '../../packages/core/auth.js';

const dedicated = Boolean(process.send && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(new URL('./main.js', import.meta.url)));
const auth = dedicated ? {
  serverMode: process.env.LOCAL_AI_TEAM_MODE === 'server',
  publicUrl: (process.env.LOCAL_AI_TEAM_PUBLIC_URL || '').replace(/\/+$/, ''),
  host: '', check: () => ({ ok: false }),
} : createAuth(process.env);
const root = fileURLToPath(new URL('../../../', import.meta.url));
// ATELIER_* names remain accepted from the project's former name.
const data = resolve(process.env.LOCAL_AI_TEAM_DATA_DIR || process.env.ATELIER_DATA_DIR || join(root, '.data'));
mkdirSync(data, { recursive: true, mode: 0o700 });
const store = openStateStore(data, { worker: dedicated });
const memory = createMemory(store);
const now = () => new Date().toISOString();
const memoryPath = (id: string) => join(data, id + '.md');
const journalPath = (id: string) => join(data, id + '-journal.md');
const missionDir = join(data, 'missions');
const revisionsDir = join(data, 'revisions');
const intakeDir = join(data, 'intake');
const testDir = join(data, 'test-runs');
mkdirSync(missionDir, { recursive: true, mode: 0o700 });
let state: State;
const streams = createStreams();
if (dedicated) streams.announceChange = () => { if (process.connected) process.send!({ type: 'change' }); };
// The state is immutable between commits: an update copies only what it changes, and only that is
// serialized. Never modify an object returned by getState() outside commit().
function commit(update: (next: State) => void) {
  const updated = produce(state, next => {
    update(next);
    compactHistory(next);
  });
  const { state: next, archive } = splitHistory(updated);
  const kept = new Set((next.projects || []).map(project => project.id));
  const removed = (state.projects || []).map(project => project.id).filter(id => !kept.has(id));
  store.save(next, { immutable: true, archive: { ...archive, removed } });
  for (const project of state.projects) {
    if (!project.videos?.length) continue;
    const current = next.projects.find(p => p.id === project.id)?.videos;
    if (current !== project.videos) for (const video of project.videos) {
      if (!current?.some(v => v.id === video.id)) videos.discard(video.id);
    }
  }
  state = next;
  streams.announceChange();
}
// Keep interactive history bounded. Published missions retain their summaries and recent output.
const keptRuns = 200;
const keptPublishedTasks = 30;
function compactHistory(next: State) {
  for (const { id } of next.projects || []) {
    const finished = (next.runs || []).filter(run => run.project === id && !run.objective && !run.discussion && !['queued', 'running'].includes(run.status));
    if (finished.length > keptRuns) {
      const dropped = new Set(finished.slice(keptRuns).map(run => run.id));
      next.runs = next.runs.filter(run => !dropped.has(run.id));
    }
    const dismissed = new Set((next.lessons || []).filter(item => item.project === id && item.status === 'dismissed' &&
      !item.recurringRemark && !item.replacedBy && !item.contradicts?.length &&
      !next.lessons.some(lesson => lesson.replacedBy?.id === item.id)).slice(100).map(item => item.id));
    if (dismissed.size) next.lessons = next.lessons.filter(item => !dismissed.has(item.id));
    const published = (next.tasks || []).filter(task => task.project === id && task.publication?.state === 'done');
    for (const task of published.slice(keptPublishedTasks)) {
      if (task.compacted) continue;
      if (task.comparison) task.comparison.diff = comparisonDiff(task.patches);
      for (const patch of [...(task.patches || []), ...(task.pull ? [task.pull] : [])]) {
        if (patch.diff?.length > 4000) patch.diff = patch.diff.slice(0, 4000) + '\n… diff tronqué dans l’historique.\n';
      }
      for (const test of task.tests || []) if (test.output) test.output = test.output.slice(-2000);
      delete task.feedback;
      task.compacted = true;
    }
  }
}
function revisionPaths() {
  return state.tasks.flatMap(task => [task.githubRepair?.result?.patch.path, task.comparison?.seed?.path,
    // A pull request opened first keeps its revision for the corrections pushed on top of it.
    ...((task.status !== 'canceled' && (task.publication?.state !== 'done' || (task.publication.early && !isMerged(task)))) ? (task.patches || []).map(patch => patch.path) : []),
  ]).filter(Boolean);
}
// Drop the bare repositories behind patches nobody can publish anymore.
function releaseRevisions(patches: { path?: string }[] = []) {
  const dirs = new Set(patches.flatMap(patch => patch.path || []).map(path => dirname(path)).filter(dir => dirname(dir) === revisionsDir));
  const retained = new Set(revisionPaths().map(path => dirname(path)));
  for (const dir of dirs) if (!retained.has(dir)) void rm(dir, { recursive: true, force: true }).catch(() => {});
}
function initialize() {
  state = store.load();
  commit(next => {
    for (const project of next.projects) {
      for (const video of project.videos || []) {
        if (video.status === 'running') {
          Object.assign(video, { status: 'failed', error: 'Rendu interrompu par l’arrêt du service.' });
          videos.discard(video.id);
        }
      }
      project.modules ??= isAssistant(project) ? [] : ['dev'];
    }
    if (!next.projects.some(isAssistant)) next.projects.push({
      id: assistantId, type: 'assistant', modules: [], name: 'Mon assistant', sample: false,
    });
    next.tasks ||= [];
    next.journal ||= [];
    next.lessons ||= [];
    next.posts ||= [];
    for (const run of next.runs.filter(run => run.status === 'running')) {
      run.status = run.objective || run.discussion ? 'queued' : 'failed';
      run.error = 'Exécution interrompue par l’arrêt du service.';
    }
    for (const task of next.tasks) {
      delete task.awaitingReview;
      if (task.status === 'canceled' && task.comparison) delete task.comparison.seed;
      if (['building', 'testing', 'reviewing'].includes(task.status)) {
        // A mission resumes from its recorded step. Without one (older database), only an objective or
        // a mission whose PR is open resumes; a mission whose PR is merged never does.
        const merged = task.publication?.early && isMerged(task);
        const resumes = !merged && (task.step || task.objectiveId || task.publication?.early);
        if (resumes && task.step) task.resumeFrom = task.step;
        task.status = resumes ? 'queued' : 'failed';
        task.error = resumes ? null : 'Mission interrompue par l’arrêt du service.';
        if (resumes && task.automatic) task.automatic.detail = 'Mission reprise après le redémarrage du service.';
      }
      if (task.publication?.state === 'sending') {
        task.publication.state = 'failed';
        task.error = 'Publication interrompue. Relance la même validation pour vérifier ce qui a été envoyé.';
      }
      if (task.status === 'changes' && task.review?.verdict === 'ready' && task.patches?.length) {
        const failures = (task.tests || []).filter(test => test.state === 'failed');
        // Older runs stored missing local images as ordinary test failures.
        for (const test of failures) {
          if (test.infrastructure === undefined && /^docker: Error response from daemon: No such image:/m.test(test.output || '')) {
            test.infrastructure = true;
          }
        }
        if (failures.length && failures.every(test => test.infrastructure)) task.retryTests = true;
      }
    }
    for (const proposal of next.inbox) {
      // An issue whose URL is saved already exists on GitHub: resuming only finishes the label step.
      if (proposal.issue?.state === 'sending') proposal.issue.state = proposal.issue.url ? 'labelFailed' : 'failed';
      for (const draft of proposal.issueDrafts || []) if (draft.state === 'sending') draft.state = 'failed';
    }
    // No call survives a restart, so past ones can be aggregated.
    for (const entry of next.usage || []) if (entry.pending) entry.pending = false;
    for (const project of next.projects) proposeRecurringLessons(next, project.id, now());
  });
  // Only directories created before this start can be orphans; newer ones belong to running missions.
  void pruneRevisions(revisionsDir, revisionPaths(), { olderThan: Date.now() }).catch(() => {});
}
const clean = (value: unknown, max = 160) => String(value ?? '').trim().slice(0, max);
const required = (value: unknown, label: string, max: number) => {
  const result = clean(value, max);
  if (!result) throw new Error(label + ' est obligatoire.');
  return result;
};
const belongs: Services['belongs'] = (items, id, project) => items.find(item => item.id === id && item.project === project);
const agentModels = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', ollama: 'Ollama local' };
function modelName(value: unknown) {
  const model = clean(value, 120);
  if (model && !/^[\w][\w.:@/-]*$/u.test(model)) throw new Error('Saisis un identifiant de modèle valide.');
  return model;
}

async function codexModels() {
  try {
    const directory = process.env.CODEX_HOME || join(homedir(), '.codex');
    const { models } = JSON.parse(await readFile(join(directory, 'models_cache.json'), 'utf8'));
    return [...new Set((models as ({ visibility?: string; slug?: string } | null)[]).filter(model => model?.visibility === 'list' && typeof model.slug === 'string').map(model => model!.slug!))];
  } catch {
    return [];
  }
}
function scopedRepos(project: Project, agent: Agent) {
  if (!hasDev(project) || !allowed(agent, 'github')) return [];
  return state.repos.filter(repo => repo.project === project.id && (repo.path || project.sample) && (!agent.repoIds || agent.repoIds.includes(repo.id)));
}
const reservations = new Set<string>();
const { lazyReviewer, reserveReviewer, releaseReviewer, awaitedReviewers, wakeReviews } = createReviewQueue(reservations, () => drainQueue());

const drainQueue = createQueue({
  leases: store.leases,
  getState: () => state, commit, belongs, now, reservations, lazyReviewer, awaitedReviewers, wakeReviews,
  executeRun: (run: Run) => executeRun(run), executeTask: (task: Task) => executeTask(task),
});

function nextQueueOrder(next: State) {
  next.queueOrder = (next.queueOrder || 0) + 1;
  return next.queueOrder;
}

const discussionBusy = (turns: Run[]) => turns.some(turn => ['queued', 'running'].includes(turn.status));
function taskUpdate(id: string, changes: Record<string, any>) {
  commit(next => {
    const task = next.tasks.find(item => item.id === id)!;
    if (changes.review) rememberReview(task, changes.review);
    const labels: Record<string, string> = { building: 'Développement', testing: 'Tests', reviewing: 'Revue', ready: 'Prêt à valider',
      changes: 'Corrections demandées', failed: 'Échec', sending: 'Publication en cours', done: 'Publié', queued: 'En attente du quota' };
    const stage = changes.status || changes.publication?.state;
    if (stage && stage !== (changes.status ? task.status : task.publication?.state)) {
      (task.events ||= []).push({ date: now(), label: changes.retryTests && stage === 'changes' ? 'Tests bloqués' : labels[stage] || stage });
    }
    Object.assign(task, changes);
    if (changes.review && !task.confidential) proposeRecurringLessons(next, task.project, now());
    task.blockedSince = deliveryBlocked(task) ? task.blockedSince || now() : null;
  });
}
const activeTask = (task: Task) => ['queued', 'building', 'testing', 'reviewing'].includes(task.status) || task.publication?.state === 'sending';
const issueVersion = (issue: { title: string; body: string }) => createHash('sha256').update(JSON.stringify([issue.title, issue.body])).digest('hex');

function tick(clock?: Date) {
  for (const project of state.projects) if (moduleEnabled(project, 'communication')) communication.announce(project.id);
  for (const schedule of state.schedules.filter(item => item.active)) {
    const slot = schedule.day === 'available' ? 'available' : scheduleSlot({ day: schedule.day, time: schedule.time! }, clock);
    if (schedule.lastSlot === slot || (slot !== 'available' && slot <= localStamp(schedule.changed))) continue;
    if (state.runs.some(run => run.scheduleId === schedule.id && run.status === 'queued')) continue;
    const project = state.projects.find(item => item.id === schedule.project);
    const agent = belongs(state.agents, schedule.agent, schedule.project);
    if (!project || !agent || !moduleEnabled(project, schedule.module ?? 'dev')) continue;
    try {
      launch(project, agent, schedule.title, schedule.instructions, schedule, slot);
    } catch (error) {
      commit(next => {
        const saved = next.schedules.find(item => item.id === schedule.id)!;
        saved.lastSlot = slot;
        if (slot === 'available') saved.active = false;
        next.runs.unshift({ id: randomUUID(), project: project.id, agent: agent.id, title: schedule.title, date: now(), scheduleId: schedule.id, module: schedule.module,
          trigger: slot === 'available' ? 'À la disponibilité' : 'Planifié', status: 'failed', error: errorMessage(error) });
      });
    }
  }
  drainQueue();
}
const boardAvailable = existsSync(join(root, 'apps/web/dist/missions.html'));
const port = Number(process.env.PORT || 4317);
const getState = () => state;
// A loopback link is useless to someone away from the server: without a public URL, send none.
const notify = createNotifier({ baseUrl: auth.serverMode ? auth.publicUrl : 'http://127.0.0.1:' + port });
const { projectNotes, memoryContext, mergeTrace, addJournal, addLessons, journalEntry, reviewLessons } = createProjectMemory({ notify, getState, commit, belongs, memory, now, localStamp, memoryPath, journalPath, searchArchive: store.searchArchive });
const { startTask, compareTask, executeTask, sendTask, prepareGithubCorrection, addressReview, requestReview, reviewDirect, allowSecrets, allowDependencies, continueCorrections, newCycle, stopLoop } = createMissions({
  getState, commit, belongs, now, clean, required, modelName, scopedRepos, activeTask, issueVersion, nextQueueOrder, drainQueue,
  taskUpdate, memoryContext, mergeTrace, addJournal, addLessons, journalEntry, releaseRevisions, missionDir, revisionsDir, intakeDir, testDir,
  reserveReviewer, releaseReviewer,
});
const { dispatchObjective, sendIssue, taskFromIssue, launchingDrafts, launchDraft, criterionChecks, recordObjectiveResult, checkObjective, refreshOutcomes } = createObjectives({ getState, startTask, commit, belongs, now, required, scopedRepos, activeTask, drainQueue, nextQueueOrder, addJournal, journalEntry, testDir });
const { launch, discussionTurns, discussionMessages, executeRun, issueDraft, recoverableProposals } = createAnalysisRuns({ startTask, notify, getState, commit, belongs, now, memory, missionDir, intakeDir, scopedRepos, drainQueue, nextQueueOrder, memoryContext, addJournal, addLessons, dispatchObjective,
  // Defined further down: read lazily when a run starts.
  capabilitiesFor: (...args: Parameters<typeof capabilitiesFor>) => capabilitiesFor(...args) });
const { automationPolls, automationAllowed, configureAutomation, pollAutomation } = createAutomation({
  getState, commit, belongs, now, clean, scopedRepos, activeTask, issueVersion, sendTask, taskFromIssue, journalEntry, releaseRevisions,
  engineBlocked: cli => Boolean(quotaBlock(state, cli)),
  async runCorrection(task: Task, repo: Repo, access, feedback, claim) {
    const agents = [task.developer, task.reviewer];
    if (agents.some(id => reservations.has(id!) || quotaBlock(state, belongs(state.agents, id, task.project)?.cli!))) return;
    if (agents.some(id => belongs(state.agents, id, task.project)?.cli !== 'ollama') && dailyBlock(state, task.project)) return;
    for (const agent of agents) reservations.add(agent!);
    try {
      claim();
      return await withLog({ project: task.project, mission: task.id }, () => keepAwake(() => withUsage({ getState, commit, project: task.project, id: task.id, now },
        () => prepareGithubCorrection(task, repo, access, feedback))));
    } catch (caught) {
      const error = asError(caught);
      if (!error.quota && !error.daily) throw error;
      // A quota pause or the daily limit must not consume the single correction attempt.
      commit(next => {
        const current = belongs(next.tasks, task.id, task.project)!;
        delete current.githubRepair;
        if (current.automatic) current.automatic.detail = error.message.slice(0, 500);
      });
    } finally {
      for (const agent of agents) reservations.delete(agent!);
      drainQueue();
    }
  },
});
// Google returns to this address after consent: it must be declared as is in the OAuth client.
const assistants = new Map<string, Assistant>();
function assistantFor(id: string): Assistant {
  const existing = assistants.get(id);
  if (existing) return existing;
  const directory = id === assistantId ? data : join(data, 'accounts', Buffer.from(id).toString('hex'));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const instance = createAssistant({ directory, now,
  getState: () => ({ projects: getState().projects.filter(p => p.id === id || !isAssistant(p)).map(p => p.id === id ? { ...p, type: 'assistant' } : p) }),
  redirectUri: (auth.serverMode ? auth.publicUrl : 'http://127.0.0.1:' + port) + '/oauth/google/callback',
  journal: entry => commit(next => addJournal(next, id, { kind: 'assistant', ...entry })) });
  assistants.set(id, instance);
  return instance;
}
function documentSettings(id: string) {
  const { google, connection, documentsEnabled } = assistantFor(id).summary();
  return { google, connection, documentsEnabled };
}
const assistant = assistantFor(assistantId);
const capabilitiesFor = createCapabilities({ getState, commit, now, required, scopedRepos, projectNotes, notify, assistant: { forProject: assistantFor },
  communication: () => ({ create: communication.create, voiceExamples: communication.voiceExamples }) });
const communication = createCommunication({ scopedRepos, getState, commit, now, notify, addJournal, capabilitiesFor });
// Decisions taken in the inbox on proposals that have their own effect: graph links, post drafts.
function onDecision(item: InboxEntry, status: 'accepted' | 'dismissed', next: State) {
  if (['graph.link', 'calendar.event'].includes(item.kind!) && status === 'accepted') assistantFor(item.project).applyProposal(item);
  if (item.kind === 'post.draft') communication.decide(next, item, status);
}
const { repo, repoRemove, repoTest, repoGithub, ...projects } = projectsActions({ serverMode: auth.serverMode, clean, required, commit, belongs, getState, releaseRevisions, memoryPath, journalPath, clearMemory: memory.clear, automationPolls, activeTask, tick });
const { prepareTeam, ...agents } = agentsActions({ clean, required, commit, belongs, getState, drainQueue, now, activeTask, agentModels, modelName, tick, launch });
const { retryAnalysis, decision, discussionSend, discussionRemove, ...devAnalyses } = analysesActions({ clean, required, commit, belongs, getState, drainQueue, nextQueueOrder, scopedRepos, launch, discussionTurns, discussionBusy, addJournal, sendIssue, recoverableProposals, issueDraft, launchingDrafts, launchDraft, onDecision });
const { memoryImport, lessonReview, ...memoryRoutes } = memoryActions({ clean, required, commit, belongs, getState, now, memoryPath, projectNotes, addJournal, reviewLessons, scopedRepos });
const devActions = {
  ...setupActions({ getState, belongs, prepareTeam, repoTest }),
  repo, repoRemove, repoTest, repoGithub, prepareTeam, memoryImport, lessonReview, ...devAnalyses,
  ...missionsActions({ addressReview, requestReview, reviewDirect, allowSecrets, allowDependencies, continueCorrections, newCycle, stopLoop, clean, required, commit, belongs, getState, drainQueue, nextQueueOrder, releaseRevisions, now, automationPolls, activeTask, scopedRepos, launch, discussionTurns, discussionBusy, discussionMessages, dispatchObjective, addJournal, criterionChecks, checkObjective, recordObjectiveResult, refreshOutcomes, startTask, compareTask, taskFromIssue, sendTask }),
  ...automationActions({ commit, belongs, getState, automationPolls, configureAutomation, pollAutomation, automationAllowed, taskUpdate }),
};
const videos = createVideos({ data, getState, commit, announceChange: streams.announceChange, modelName, now });
const actions = {
  ...videos.actions,
  ...welcomeActions({ commit, required, modelName, agentModels }),
  ...projects, ...agents, ...memoryRoutes, retryAnalysis, ...documentActions({ assistantFor, getState, commit, now, belongs, decision }), discussionSend, discussionRemove,
  ...Object.fromEntries(Object.keys(assistantActions({ assistant, commit, getState, now, tick })).map(name =>
    [name, (context: ActionContext) => (assistantActions({ assistant: assistantFor(context.projectId), commit, getState, now, tick }) as Record<string, ActionHandler>)[name](context)])),
  ...communicationActions({ communication, commit, belongs, getState, clean, required }),
  ...askActions({ required, getState, scopedRepos, belongs, handlers: (): Record<string, ActionHandler> => ({ ...actions, ...devActions }) }),
  projectBudget({ input, projectId, project }: { input: ActionInput; projectId: string; project: Project }) {
    const dailyCalls = dailyCallLimit(input.dailyCalls, project.budget?.dailyCalls);
    commit(next => { next.projects.find(item => item.id === projectId)!.budget = { dailyCalls }; });
  },
  // Lifts a quota pause early, for instance after a plan upgrade or an earlier reset.
  resumeEngine({ input }: { input: ActionInput }) {
    if (!Object.hasOwn(state.engineQuota || {}, input.engine)) throw new Error('Ce moteur n’est pas en pause.');
    commit(next => { delete next.engineQuota![input.engine]; });
    drainQueue();
  },
};

const reads = createReads({ getState, usageHistory: () => store.usageHistory(), projectNotes, auth });
const reply = (status: number, body?: unknown) => ({ status, body });

/** Project and page a client displays, to send it only what it needs. */
type Scope = { project?: string | null; page?: string | null };
async function snapshot(scope?: Scope) {
  const models = await codexModels();
  return projectSnapshot(state, models, scope);
}

function projectSnapshot(state: State, models: string[], scope?: Scope) {
  // Keep the cross-project decision view and the v0.4 client intact.
  if (scope && scope.page !== 'inbox' && scope.page !== 'overview' && state.projects.some(p => p.id === scope.project)) {
    const id = scope.project;
    state = { ...state, scopedProject: id };
    for (const key of ['tasks', 'runs', 'journal', 'lessons', 'posts', 'schedules', 'inbox', 'agents', 'repos']) {
      state[key] = (state[key] || []).filter((item: { project: string }) => item.project === id);
    }
  }
  const inbox = state.inbox.map(item => ({ ...item, recoverableProposals: recoverableProposals(item).map(({ number, title }) => ({ number, title })) }));
  const metrics = Object.fromEntries(state.projects.map(({ id }) => [id, deliveryMetrics(state.tasks.filter(task => task.project === id))]));
  const reviews = Object.fromEntries(state.projects.map(({ id }) => [id, weeklyReview(state.tasks, state.runs, id)]));
  const journal = state.projects.flatMap(({ id }) => state.journal.filter(entry => entry.project === id).slice(0, 60));
  const { usage = [], ...snapshot } = state;
  const calls = [...store.usageHistory(), ...usage];
  const workspaces = state.projects.map(project => state.scopedProject && project.id !== state.scopedProject
    ? { id: project.id, name: project.name, modules: project.modules, type: project.type, sample: project.sample }
    : ({ ...project, catalog: catalog(project), engineStatus: engineStatus({ ...state, usage: calls }, project.id), modelUsage: usageSummary(
    calls.filter(entry => entry.project === project.id), state.tasks.filter(task => task.project === project.id)) }));
  const personal = workspaces.find(isAssistant);
  return { ...snapshot, projects: workspaces.filter(project => !isAssistant(project)).map(p => state.scopedProject && p.id !== state.scopedProject ? p : moduleEnabled(p, 'assistant') ? { ...p, ...assistantFor(p.id).summary() } : { ...p, ...documentSettings(p.id) }), assistant: personal && (state.scopedProject && personal.id !== state.scopedProject ? personal : { ...personal, ...assistant.summary() }), inbox, journal, tasks: state.tasks.map(taskSummary), metrics, reviews,
    lessonOutcomes: Object.fromEntries(lessonOutcomes(state.tasks)), lessonDuplicates: lessonDuplicates(state.lessons),
    videoEngine: videos.summary(), codexModels: models, skills: skillCatalog, onboardingVersion: 1, boardAvailable, ...(auth.serverMode ? { serverMode: true } : {}) };
}

async function contextFor(params: URLSearchParams) {
  const project = state.projects.find(item => item.id === params.get('project'));
  if (!project) return reply(404, { error: 'Projet introuvable.' });
  const repos = state.repos.filter(repo => repo.project === project.id && (!params.get('repo') || [repo.id, repo.name].includes(params.get('repo')!)));
  const files = params.getAll('file').map(file => clean(file, 300)).filter(Boolean).slice(0, 40);
  const context = await memoryContext(project.id, clean(params.get('brief'), 2000), repos, files);
  const inScope = (item: { project: string; repo?: string }) => item.project === project.id && (!item.repo || repos.some(repo => repo.id === item.repo));
  return reply(200, { project: { id: project.id, name: project.name }, context, trace: context.trace,
    lessons: state.lessons.filter(item => inScope(item) && activeLesson(item))
      .map(({ id, text, repo, files: paths, review }) => ({ id, text, repo, files: paths, stale: Boolean(review?.stale) })),
    pending: state.lessons.filter(item => inScope(item) && item.status === 'pending' && !item.replacedBy).length,
    journal: state.journal.filter(item => inScope(item) && item.kind !== 'lesson').slice(0, 40)
      .map(({ date, kind, title, detail, repo }) => ({ date, kind, title, detail, repo })) });
}

function exportMemory(projectId: string) {
  const project = state.projects.find(item => item.id === projectId);
  if (!project) return reply(404, { error: 'Projet introuvable.' });
  return reply(200, formatSharedMemory({ project: project.name, notes: projectNotes(project.id), date: now().slice(0, 10),
    lessons: state.lessons.filter(item => item.project === project.id && activeLesson(item)),
    repos: state.repos.filter(repo => repo.project === project.id) }));
}

function findPatch(params: URLSearchParams) {
  const task = state.tasks.find(task => task.id === params.get('task'));
  const patch = task?.patches?.find(patch => patch.id === params.get('repo') && patch.sha === params.get('sha'));
  return patch && { sha: patch.sha, diff: patch.diff };
}

async function completeGoogle(params: URLSearchParams) {
  const [id, assistant] = [...assistants].find(([, service]) => service.ownsState(params.get('state'))) ?? [assistantId, assistantFor(assistantId)];
  await assistant.completeGoogle(params).then(() => assistant.connectionResult(null), (error: unknown) => assistant.connectionResult(errorMessage(error)));
  return id === assistantId ? '/#assistant/accounts' : '/#accounts/' + encodeURIComponent(id);
}

async function dispatch(input: ActionInput) {
  const project = state.projects.find(item => item.id === input.project);
  const id = clean(input.id) || randomUUID();
  const devAction = Object.hasOwn(devActions, input.action);
  if (!devAction && !Object.hasOwn(actions, input.action)) throw new Error('Action inconnue.');
  if (!project && !['project', 'importBrand', 'chooseFolder', 'welcome', 'detectEngines', 'ollamaModels'].includes(input.action)) throw new Error('Projet introuvable.');
  const projectId = project?.id!;
  const agent = project && belongs(state.agents, input.agent, projectId);
  if (devAction && !hasDev(project)) throw new Error('Cette action requiert le module Dev.');
  const handlers = (devAction ? devActions : actions) as Record<string, ActionHandler>;
  const result = await handlers[input.action]({ input, reply, project: project!, projectId: projectId!, id, agent });
  return result ?? reply(200, { ok: true });
}

export function startJobs() {
  tick();
  const timer = setInterval(tick, 15_000).unref();
  const poll = () => {
    for (const project of state.projects) {
      if (!hasDev(project)) continue;
      void pollAutomation(project.id);
      void refreshOutcomes(project.id);
      void reviewLessons(project.id).catch(() => {});
    }
  };
  poll();
  const polling = setInterval(poll, 60_000).unref();
  return () => { clearInterval(timer); clearInterval(polling); };
}

export const apiRuntime = {
  videoProject: (project: string) => {
    const item = state.projects.find(p => p.id === project);
    return item && { id: item.id, modules: item.modules, type: item.type, videos: item.videos?.map(({ id, status }) => ({ id, status })) };
  },
  workerStatus() {
    const pending = [...state.tasks, ...state.runs].filter(item => item.status === 'queued');
    return { online: true, at: Date.now(), queued: pending.length, waitingQuota: pending.filter(item => item.waiting).length, busyAgents: reservations.size };
  },
  restartWorker: () => false,
  host: auth.host, port, reads, auth, streams, responseHeaders, refusal,
  acceptsHost: (host: string | undefined) => acceptsHost(auth, port, host),
  snapshot, contextFor, exportMemory, findPatch, completeGoogle, dispatch,
  serveVideo: videos.serve, publicDir: join(root, 'apps/web/dist'), boardAvailable,
};
initialize();
export { scheduleSlot, tick, pollAutomation, capabilitiesFor, store };
