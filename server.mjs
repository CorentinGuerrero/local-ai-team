import { createVideos } from './communication/video.mjs';
import { createCapabilities } from './capabilities/index.mjs';
import { createAssistant } from './assistant/assistant.mjs';
import { createReviewQueue } from './dev/review-queue.mjs';
import { skillCatalog } from './agents/skills.mjs';
import { welcomeActions } from './routes/welcome.mjs';
import { documentActions } from './routes/documents.mjs';
import { assistantActions } from './routes/assistant.mjs';
import { createCommunication } from './communication/communication.mjs';
import { communicationActions } from './routes/communication.mjs';
import { allowed, catalog, assistantId, hasDev, isAssistant, moduleEnabled } from './core/project-modules.mjs';
import { dailyBlock, dailyCallLimit, engineStatus, quotaBlock, usageSummary, withUsage } from './core/usage.mjs';
import { produce } from './core/draft.mjs';
import { splitHistory } from './core/history.mjs';
import { askActions } from './routes/ask.mjs';
import { setupActions } from './routes/setup.mjs';
import { projectsActions } from './routes/projects.mjs';
import { agentsActions } from './routes/agents.mjs';
import { analysesActions } from './routes/analyses.mjs';
import { missionsActions } from './routes/missions.mjs';
import { automationActions } from './routes/automation.mjs';
import { memoryActions } from './routes/memory.mjs';
import { createAutomation } from './dev/automation.mjs';
import { canCompareTask, comparisonDiff, comparisonResults, createMissions } from './dev/missions.mjs';
import { activeLesson, createProjectMemory, formatSharedMemory, lessonDuplicates, lessonOutcomes, proposeRecurringLessons, rememberReview } from './core/project-memory.mjs';
import { createObjectives } from './dev/objectives.mjs';
import { createAnalysisRuns } from './agents/analysis-runs.mjs';
import { createNotifier } from './core/notify.mjs';
import { keepAwake } from './core/process.mjs';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStateStore } from './core/storage.mjs';
import { createMemory } from './core/memory.mjs';
import { deliveryBlocked, deliveryMetrics, isMerged, taskSummary, weeklyReview } from './dev/delivery.mjs';
import { pruneRevisions } from './dev/git.mjs';
import { createAuth } from './core/auth.mjs';

const isMain = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
// Read first: an unsafe configuration stops the service before it opens anything, and the
// password leaves process.env before any child process starts.
let auth;
try {
  auth = createAuth(process.env);
} catch (error) {
  if (!isMain) throw error;
  console.error('Local AI Team · ' + error.message);
  process.exit(1);
}

const root = fileURLToPath(new URL('.', import.meta.url));
// ATELIER_* names remain accepted from the project's former name.
const data = resolve(process.env.LOCAL_AI_TEAM_DATA_DIR || process.env.ATELIER_DATA_DIR || join(root, '.data'));
mkdirSync(data, { recursive: true, mode: 0o700 });
const store = openStateStore(data);
const memory = createMemory(store);
const now = () => new Date().toISOString();
const memoryPath = id => join(data, id + '.md');
const journalPath = id => join(data, id + '-journal.md');
const missionDir = join(data, 'missions');
const revisionsDir = join(data, 'revisions');
const intakeDir = join(data, 'intake');
const testDir = join(data, 'test-runs');
mkdirSync(missionDir, { recursive: true, mode: 0o700 });
let state;
// Open /api/events streams. Each state change sends one coalesced event so the interface
// refreshes on change instead of polling.
// Each stream keeps the access that opened it, and closes once that access ends.
const watchers = new Map();
let stateVersion = 0;
function closeStream(res) {
  watchers.delete(res);
  res.end();
}
let changeTimer;
function announceChange() {
  stateVersion++;
  if (changeTimer || !watchers.size) return;
  changeTimer = setTimeout(() => {
    changeTimer = undefined;
    for (const [res, access] of watchers) {
      if (access.valid()) res.write('event: change\ndata: ' + stateVersion + '\n\n');
      else closeStream(res);
    }
  }, 150);
  changeTimer.unref?.();
}
// The state is immutable between commits: an update copies only what it changes, and only that is
// serialized. Never modify an object returned by getState() outside commit().
function commit(update) {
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
  announceChange();
}
// Keep interactive history bounded. Published missions retain their summaries and recent output.
const keptRuns = 200;
const keptPublishedTasks = 30;
function compactHistory(next) {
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
function releaseRevisions(patches = []) {
  const dirs = new Set(patches.map(patch => patch.path).filter(Boolean).map(path => dirname(path)).filter(dir => dirname(dir) === revisionsDir));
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
const clean = (value, max = 160) => String(value ?? '').trim().slice(0, max);
const required = (value, label, max) => {
  const result = clean(value, max);
  if (!result) throw new Error(label + ' est obligatoire.');
  return result;
};
const belongs = (items, id, project) => items.find(item => item.id === id && item.project === project);
const agentModels = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', ollama: 'Ollama local' };
function modelName(value) {
  const model = clean(value, 120);
  if (model && !/^[\w][\w.:@/-]*$/u.test(model)) throw new Error('Saisis un identifiant de modèle valide.');
  return model;
}

async function codexModels() {
  try {
    const directory = process.env.CODEX_HOME || join(homedir(), '.codex');
    const { models } = JSON.parse(await readFile(join(directory, 'models_cache.json'), 'utf8'));
    return [...new Set(models.filter(model => model?.visibility === 'list' && typeof model.slug === 'string').map(model => model.slug))];
  } catch {
    return [];
  }
}
function scopedRepos(project, agent) {
  if (!hasDev(project) || !allowed(agent, 'github')) return [];
  return state.repos.filter(repo => repo.project === project.id && (repo.path || project.sample) && (!agent.repoIds || agent.repoIds.includes(repo.id)));
}
const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' });
function scheduleSlot({ day, time }, clock = new Date()) {
  const parts = Object.fromEntries(dateFormat.formatToParts(clock).map(part => [part.type, part.value]));
  if (day === 'hourly') return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':00';
  const calendar = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  const elapsed = day === 'daily' ? 0 : (calendar.getUTCDay() - Number(day) + 7) % 7;
  const wait = elapsed === 0 && parts.hour + ':' + parts.minute < time;
  calendar.setUTCDate(calendar.getUTCDate() - elapsed - (wait ? (day === 'daily' ? 1 : 7) : 0));
  return calendar.toISOString().slice(0, 10) + 'T' + time;
}
function localStamp(date) {
  const parts = Object.fromEntries(dateFormat.formatToParts(new Date(date)).map(part => [part.type, part.value]));
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
}
const reservations = new Set();
const { lazyReviewer, reserveReviewer, releaseReviewer, awaitedReviewers, wakeReviews } = createReviewQueue(reservations, () => drainQueue());

function drainQueue() {
  const ordered = [
    ...state.runs.filter(run => run.status === 'queued').reverse().map(run => ({ item: run, ids: [run.agent], run: true })),
    ...state.tasks.filter(task => task.status === 'queued').reverse().map(task => ({
      item: task, ids: task.kind === 'pull' ? [task.reviewer] : lazyReviewer(task) ? [task.developer] : [task.developer, task.reviewer], run: false,
    })),
  ].sort((a, b) => a.item.order - b.item.order);
  // A tech lead awaited by a review is not taken by a new job in between.
  const blocked = new Set([...reservations, ...awaitedReviewers()]);
  for (const job of ordered) {
    const project = state.projects.find(item => item.id === job.item.project);
    if (!moduleEnabled(project, job.run ? job.item.module ?? 'dev' : 'dev')) continue;
    if (job.run && job.item.scheduleId && !job.item.manualScheduleRun && !job.item.waiting && !belongs(state.schedules, job.item.scheduleId, job.item.project)?.active) continue;
    // An engine at its subscription quota keeps its jobs queued; tick() retries after the reset.
    if (job.ids.some(id => quotaBlock(state, belongs(state.agents, id, job.item.project)?.cli))) continue;
    // A project at its daily limit waits for the next day, or for a higher limit.
    if (job.item.waiting?.daily && dailyBlock(state, job.item.project)) continue;
    const available = job.ids.every(id => !blocked.has(id));
    for (const id of job.ids) blocked.add(id);
    if (!available) continue;
    for (const id of job.ids) reservations.add(id);
    void settle(job);
  }

  async function settle(job) {
    let failed = false;
    try {
      await keepAwake(() => withUsage({ getState, commit, project: job.item.project, id: job.item.id, now },
        () => job.run ? executeRun(job.item) : executeTask(job.item)));
    } catch (error) {
      failed = true;
      console.error('Local AI Team · ' + (job.run ? 'analyse ' : 'mission ') + job.item.id + ' : ' + error.message);
    } finally {
      // A canceled mission still owns its agents until its running work and cleanup finish.
      for (const id of job.ids) reservations.delete(id);
      wakeReviews();
      // A job that failed before leaving the queue (an unwritable database, for instance) would be picked
      // again at once and loop; the queue waits a few seconds before trying again.
      if (failed) setTimeout(drainQueue, 5000).unref?.();
      else drainQueue();
    }
  }
}

function nextQueueOrder(next) {
  next.queueOrder = (next.queueOrder || 0) + 1;
  return next.queueOrder;
}

const discussionBusy = turns => turns.some(turn => ['queued', 'running'].includes(turn.status));
function taskUpdate(id, changes) {
  commit(next => {
    const task = next.tasks.find(item => item.id === id);
    if (changes.review) rememberReview(task, changes.review);
    const labels = { building: 'Développement', testing: 'Tests', reviewing: 'Revue', ready: 'Prêt à valider',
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
const activeTask = task => ['queued', 'building', 'testing', 'reviewing'].includes(task.status) || task.publication?.state === 'sending';
const issueVersion = issue => createHash('sha256').update(JSON.stringify([issue.title, issue.body])).digest('hex');

function tick(clock) {
  for (const project of state.projects) if (moduleEnabled(project, 'communication')) communication.announce(project.id);
  for (const schedule of state.schedules.filter(item => item.active)) {
    const slot = schedule.day === 'available' ? 'available' : scheduleSlot(schedule, clock);
    if (schedule.lastSlot === slot || (slot !== 'available' && slot <= localStamp(schedule.changed))) continue;
    if (state.runs.some(run => run.scheduleId === schedule.id && run.status === 'queued')) continue;
    const project = state.projects.find(item => item.id === schedule.project);
    const agent = belongs(state.agents, schedule.agent, schedule.project);
    if (!project || !agent || !moduleEnabled(project, schedule.module ?? 'dev')) continue;
    try {
      launch(project, agent, schedule.title, schedule.instructions, schedule, slot);
    } catch (error) {
      commit(next => {
        const saved = next.schedules.find(item => item.id === schedule.id);
        saved.lastSlot = slot;
        if (slot === 'available') saved.active = false;
        next.runs.unshift({ id: randomUUID(), project: project.id, agent: agent.id, title: schedule.title, date: now(), scheduleId: schedule.id, module: schedule.module,
          trigger: slot === 'available' ? 'À la disponibilité' : 'Planifié', status: 'failed', error: error.message });
      });
    }
  }
  drainQueue();
}
const staticFiles = {
  '/': ['index.html', 'text/html'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/style.css': ['style.css', 'text/css'],
  ...Object.fromEntries(['vector', 'deck', 'pptx', 'visual', 'app', 'ui', 'markdown', 'dashboard', 'missions', 'forms', 'memory-view'].map(name =>
    ['/' + name + '.js', [name + '.js', 'text/javascript']])),
  '/vendor/manrope.woff2': ['vendor/manrope.woff2', 'font/woff2'],
  '/vendor/idiomorph.js': ['vendor/idiomorph.js', 'text/javascript'],
};
const port = Number(process.env.PORT || 4317);
const getState = () => state;
// A loopback link is useless to someone away from the server: without a public URL, send none.
const notify = createNotifier({ baseUrl: auth.serverMode ? auth.publicUrl : 'http://127.0.0.1:' + port });
const { projectNotes, memoryContext, mergeTrace, addJournal, addLessons, journalEntry, reviewLessons } = createProjectMemory({ notify, getState, commit, belongs, memory, now, localStamp, memoryPath, journalPath, searchArchive: store.searchArchive });
const { startTask, compareTask, executeTask, sendTask, prepareGithubCorrection, addressReview, requestReview, continueCorrections, newCycle, stopLoop } = createMissions({
  getState, commit, belongs, now, clean, required, modelName, scopedRepos, activeTask, issueVersion, nextQueueOrder, drainQueue,
  taskUpdate, memoryContext, mergeTrace, addJournal, addLessons, journalEntry, releaseRevisions, missionDir, revisionsDir, intakeDir, testDir,
  reserveReviewer, releaseReviewer,
});
const { dispatchObjective, sendIssue, taskFromIssue, launchingDrafts, launchDraft, criterionChecks, recordObjectiveResult, checkObjective, refreshOutcomes } = createObjectives({ getState, startTask, commit, belongs, now, required, scopedRepos, activeTask, drainQueue, nextQueueOrder, addJournal, journalEntry, testDir });
const { launch, discussionTurns, discussionMessages, executeRun, issueDraft, recoverableProposals } = createAnalysisRuns({ startTask, notify, getState, commit, belongs, now, memory, missionDir, intakeDir, scopedRepos, drainQueue, nextQueueOrder, memoryContext, addJournal, addLessons, dispatchObjective,
  // Defined further down: read lazily when a run starts.
  capabilitiesFor: (...args) => capabilitiesFor(...args) });
const { automationPolls, automationAllowed, configureAutomation, pollAutomation } = createAutomation({
  getState, commit, belongs, now, clean, scopedRepos, activeTask, issueVersion, sendTask, taskFromIssue, journalEntry, releaseRevisions,
  engineBlocked: cli => Boolean(quotaBlock(state, cli)),
  async runCorrection(task, repo, access, feedback, claim) {
    const agents = [task.developer, task.reviewer];
    if (agents.some(id => reservations.has(id) || quotaBlock(state, belongs(state.agents, id, task.project)?.cli))) return;
    if (agents.some(id => belongs(state.agents, id, task.project)?.cli !== 'ollama') && dailyBlock(state, task.project)) return;
    for (const agent of agents) reservations.add(agent);
    try {
      claim();
      return await keepAwake(() => withUsage({ getState, commit, project: task.project, id: task.id, now },
        () => prepareGithubCorrection(task, repo, access, feedback)));
    } catch (error) {
      if (!error.quota && !error.daily) throw error;
      // A quota pause or the daily limit must not consume the single correction attempt.
      commit(next => {
        const current = belongs(next.tasks, task.id, task.project);
        delete current.githubRepair;
        if (current.automatic) current.automatic.detail = error.message.slice(0, 500);
      });
    } finally {
      for (const agent of agents) reservations.delete(agent);
      drainQueue();
    }
  },
});
// Google returns to this address after consent: it must be declared as is in the OAuth client.
const assistants = new Map();
function assistantFor(id) {
  if (assistants.has(id)) return assistants.get(id);
  const directory = id === assistantId ? data : join(data, 'accounts', Buffer.from(id).toString('hex'));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const instance = createAssistant({ directory, now,
  getState: () => ({ projects: getState().projects.filter(p => p.id === id || !isAssistant(p)).map(p => p.id === id ? { ...p, type: 'assistant' } : p) }),
  redirectUri: (auth.serverMode ? auth.publicUrl : 'http://127.0.0.1:' + port) + '/oauth/google/callback',
  journal: entry => commit(next => addJournal(next, id, { kind: 'assistant', ...entry })) });
  assistants.set(id, instance);
  return instance;
}
function documentSettings(id) {
  const { google, connection, documentsEnabled } = assistantFor(id).summary();
  return { google, connection, documentsEnabled };
}
const assistant = assistantFor(assistantId);
const capabilitiesFor = createCapabilities({ getState, commit, now, required, scopedRepos, projectNotes, notify, assistant: { forProject: assistantFor },
  communication: () => ({ create: communication.create, voiceExamples: communication.voiceExamples }) });
const communication = createCommunication({ scopedRepos, getState, commit, now, notify, addJournal, capabilitiesFor });
// Decisions taken in the inbox on proposals that have their own effect: graph links, post drafts.
function onDecision(item, status, next) {
  if (['graph.link', 'calendar.event'].includes(item.kind) && status === 'accepted') assistantFor(item.project).applyProposal(item);
  if (item.kind === 'post.draft') communication.decide(next, item, status);
}
const { repo, repoRemove, repoTest, repoGithub, ...projects } = projectsActions({ serverMode: auth.serverMode, clean, required, commit, belongs, getState, releaseRevisions, memoryPath, journalPath, clearMemory: memory.clear, automationPolls, activeTask, tick });
const { prepareTeam, ...agents } = agentsActions({ clean, required, commit, belongs, getState, drainQueue, now, activeTask, agentModels, modelName, tick, launch });
const { retryAnalysis, decision, discussionSend, discussionRemove, ...devAnalyses } = analysesActions({ clean, required, commit, belongs, getState, drainQueue, nextQueueOrder, scopedRepos, launch, discussionTurns, discussionBusy, addJournal, sendIssue, recoverableProposals, issueDraft, launchingDrafts, launchDraft, onDecision });
const { memoryImport, lessonReview, ...memoryRoutes } = memoryActions({ clean, required, commit, belongs, getState, now, memoryPath, projectNotes, addJournal, reviewLessons, scopedRepos });
const devActions = {
  ...setupActions({ getState, belongs, prepareTeam, repoTest }),
  repo, repoRemove, repoTest, repoGithub, prepareTeam, memoryImport, lessonReview, ...devAnalyses,
  ...missionsActions({ addressReview, requestReview, continueCorrections, newCycle, stopLoop, clean, required, commit, belongs, getState, drainQueue, nextQueueOrder, releaseRevisions, now, automationPolls, activeTask, scopedRepos, launch, discussionTurns, discussionBusy, discussionMessages, dispatchObjective, addJournal, criterionChecks, checkObjective, recordObjectiveResult, refreshOutcomes, startTask, compareTask, taskFromIssue, sendTask }),
  ...automationActions({ commit, belongs, getState, automationPolls, configureAutomation, pollAutomation, automationAllowed, taskUpdate }),
};
const videos = createVideos({ data, getState, commit, announceChange, modelName, now });
const actions = {
  ...videos.actions,
  ...welcomeActions({ commit, required, modelName, agentModels }),
  ...projects, ...agents, ...memoryRoutes, retryAnalysis, ...documentActions({ assistantFor, getState, commit, now, belongs, decision }), discussionSend, discussionRemove,
  ...Object.fromEntries(Object.keys(assistantActions({ assistant, commit, getState, now, tick })).map(name =>
    [name, ctx => assistantActions({ assistant: assistantFor(ctx.projectId), commit, getState, now, tick })[name](ctx)])),
  ...communicationActions({ communication, commit, belongs, getState, clean, required }),
  ...askActions({ required, getState, scopedRepos, belongs, handlers: () => ({ ...actions, ...devActions }) }),
  projectBudget({ input, projectId, project }) {
    const dailyCalls = dailyCallLimit(input.dailyCalls, project.budget?.dailyCalls);
    commit(next => { next.projects.find(item => item.id === projectId).budget = { dailyCalls }; });
  },
  // Lifts a quota pause early, for instance after a plan upgrade or an earlier reset.
  resumeEngine({ input }) {
    if (!Object.hasOwn(state.engineQuota || {}, input.engine)) throw new Error('Ce moteur n’est pas en pause.');
    commit(next => { delete next.engineQuota[input.engine]; });
    drainQueue();
  },
};

const server = createServer(async (req, res) => {
  const reply = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'" });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
    return status;
  };
  // Same origin and JSON only, so that another site cannot post on behalf of the browser.
  const sameOrigin = () => req.headers['content-type'] === 'application/json' &&
    (auth.serverMode ? ['http://', 'https://'] : ['http://']).some(scheme => req.headers.origin === scheme + req.headers.host);
  const readBody = async limit => {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > limit) return null;
    }
    return body;
  };
  const refuse = ({ retryAfter }, message) => {
    if (!retryAfter) return reply(401, { error: message });
    res.setHeader('Retry-After', String(retryAfter));
    return reply(429, { error: 'Trop de tentatives. Réessaie dans ' + Math.ceil(retryAfter / 60) + ' min.' });
  };
  try {
    // The server mode is reached under any name; its routes are protected by authentication.
    if (!auth.serverMode && !['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host)) return reply(403, { error: 'Hôte invalide.' });
    const endpoint = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET' && Object.hasOwn(staticFiles, endpoint)) {
      const [file, type] = staticFiles[endpoint];
      return reply(200, readFileSync(join(root, 'public', file)), type);
    }
    if (req.method === 'GET' && endpoint === '/api/session') {
      // Only the cookie is read here: this public route must not check bearer tokens.
      const authenticated = !auth.serverMode || auth.check({ headers: { cookie: req.headers.cookie } }).ok;
      return reply(200, { mode: auth.serverMode ? 'server' : 'local', authenticated });
    }
    if (auth.serverMode && req.method === 'POST' && ['/api/login', '/api/logout'].includes(endpoint)) {
      if (!sameOrigin()) return reply(403, { error: 'Origine invalide.' });
      if (endpoint === '/api/logout') {
        const { key, cookie } = auth.logout(req);
        if (key) for (const [stream, access] of watchers) if (access.key === key) closeStream(stream);
        res.setHeader('Set-Cookie', cookie);
        return reply(200, { ok: true });
      }
      const body = await readBody(4096);
      if (body === null) return reply(413, { error: 'Contenu trop long.' });
      const result = await auth.login(req, JSON.parse(body)?.password);
      if (!result.ok) return refuse(result, 'Mot de passe incorrect.');
      res.setHeader('Set-Cookie', result.cookie);
      return reply(200, { ok: true });
    }
    // Return of the Google consent. Only a state created by "Connecter Google", single-use and valid 10 minutes, is accepted.
    if (req.method === 'GET' && endpoint === '/oauth/google/callback') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const [id, assistant] = [...assistants].find(([, service]) => service.ownsState(params.get('state'))) ?? [assistantId, assistantFor(assistantId)];
      await assistant.completeGoogle(params).then(() => assistant.connectionResult(null), error => assistant.connectionResult(error.message));
      res.writeHead(302, { Location: id === assistantId ? '/#assistant/accounts' : '/#accounts/' + encodeURIComponent(id), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      return res.end();
    }
    // Every other API route requires access in server mode.
    let access;
    if (endpoint.startsWith('/api/')) {
      access = auth.check(req);
      if (!access.ok) return refuse(access, 'Authentification requise.');
    }
    if (req.method === 'GET' && endpoint === '/api/video') return await videos.serve(req, res, reply);
    if (req.method === 'GET' && endpoint === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
      res.write('retry: 2000\nevent: change\ndata: ' + stateVersion + '\n\n');
      watchers.set(res, access);
      const keepAlive = setInterval(() => {
        if (!watchers.has(res)) return clearInterval(keepAlive);
        if (access.valid()) res.write(': ping\n\n');
        else closeStream(res);
      }, 25_000);
      keepAlive.unref?.();
      req.on('close', () => {
        clearInterval(keepAlive);
        watchers.delete(res);
      });
      return 200;
    }
    if (req.method === 'GET' && endpoint === '/api/state') {
      const models = await codexModels();
      const inbox = state.inbox.map(item => ({ ...item, recoverableProposals: recoverableProposals(item).map(({ number, title }) => ({ number, title })) }));
      const metrics = Object.fromEntries(state.projects.map(({ id }) => [id, deliveryMetrics(state.tasks.filter(task => task.project === id))]));
      const reviews = Object.fromEntries(state.projects.map(({ id }) => [id, weeklyReview(state.tasks, state.runs, id)]));
      const journal = state.projects.flatMap(({ id }) => state.journal.filter(entry => entry.project === id).slice(0, 60));
      const { usage = [], ...snapshot } = state;
      const calls = [...store.usageHistory(), ...usage];
      const workspaces = state.projects.map(project => ({ ...project, catalog: catalog(project), engineStatus: engineStatus({ ...state, usage: calls }, project.id), modelUsage: usageSummary(
        calls.filter(entry => entry.project === project.id), state.tasks.filter(task => task.project === project.id)) }));
      const personal = workspaces.find(isAssistant);
      return reply(200, { ...snapshot, projects: workspaces.filter(project => !isAssistant(project)).map(p => moduleEnabled(p, 'assistant') ? { ...p, ...assistantFor(p.id).summary() } : { ...p, ...documentSettings(p.id) }), assistant: personal && { ...personal, ...assistant.summary() }, inbox, journal, tasks: state.tasks.map(taskSummary), metrics, reviews,
        lessonOutcomes: Object.fromEntries(lessonOutcomes(state.tasks)), lessonDuplicates: lessonDuplicates(state.lessons),
        videoEngine: videos.summary(), codexModels: models, skills: skillCatalog, onboardingVersion: 1, ...(auth.serverMode ? { serverMode: true } : {}) });
    }
    if (req.method === 'GET' && endpoint === '/api/task') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const task = belongs(state.tasks, params.get('id'), params.get('project'));
      return task ? reply(200, { ...task, canCompare: canCompareTask(task), comparisonResults: comparisonResults(task, { ...state, usage: [...store.usageHistory(), ...(state.usage || [])] }) })
        : reply(404, { error: 'Mission introuvable.' });
    }
    if (req.method === 'GET' && endpoint === '/api/memory') {
      const id = new URL(req.url, 'http://localhost').searchParams.get('project');
      if (!state.projects.some(project => project.id === id)) return reply(404, { error: 'Projet introuvable.' });
      return reply(200, { notes: projectNotes(id) });
    }
    // Read endpoints for the MCP server (mcp-server.mjs), which runs in agent sessions outside the browser.
    if (req.method === 'GET' && endpoint === '/api/projects') {
      return reply(200, { projects: state.projects.filter(project => !project.sample && !isAssistant(project)).map(({ id, name, description, modules }) => ({ id, name, description, modules,
        repos: state.repos.filter(repo => repo.project === id).map(({ id: repo, name: repoName, path }) => ({ id: repo, name: repoName, path })) })) });
    }
    if (req.method === 'GET' && endpoint === '/api/memory/context') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const project = state.projects.find(item => item.id === params.get('project'));
      if (!project) return reply(404, { error: 'Projet introuvable.' });
      const repos = state.repos.filter(repo => repo.project === project.id && (!params.get('repo') || [repo.id, repo.name].includes(params.get('repo'))));
      const files = params.getAll('file').map(file => clean(file, 300)).filter(Boolean).slice(0, 40);
      const context = await memoryContext(project.id, clean(params.get('brief'), 2000), repos, files);
      const inScope = item => item.project === project.id && (!item.repo || repos.some(repo => repo.id === item.repo));
      return reply(200, { project: { id: project.id, name: project.name }, context, trace: context.trace,
        lessons: state.lessons.filter(item => inScope(item) && activeLesson(item))
          .map(({ id, text, repo, files: paths, review }) => ({ id, text, repo, files: paths, stale: Boolean(review?.stale) })),
        pending: state.lessons.filter(item => inScope(item) && item.status === 'pending' && !item.replacedBy).length,
        journal: state.journal.filter(item => inScope(item) && item.kind !== 'lesson').slice(0, 40)
          .map(({ date, kind, title, detail, repo }) => ({ date, kind, title, detail, repo })) });
    }
    if (req.method === 'GET' && endpoint === '/api/memory/export') {
      const project = state.projects.find(item => item.id === new URL(req.url, 'http://localhost').searchParams.get('project'));
      if (!project) return reply(404, { error: 'Projet introuvable.' });
      res.setHeader('Content-Disposition', 'attachment; filename="memoire.md"');
      return reply(200, formatSharedMemory({ project: project.name, notes: projectNotes(project.id), date: now().slice(0, 10),
        lessons: state.lessons.filter(item => item.project === project.id && activeLesson(item)),
        repos: state.repos.filter(repo => repo.project === project.id) }), 'text/markdown');
    }
    if (req.method === 'GET' && endpoint === '/api/patch') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const task = state.tasks.find(task => task.id === params.get('task'));
      const patch = task?.patches?.find(patch => patch.id === params.get('repo') && patch.sha === params.get('sha'));
      if (!patch) return reply(404, { error: 'Diff introuvable.' });
      res.setHeader('Content-Disposition', 'attachment; filename="local-ai-team-' + patch.sha.slice(0, 12) + '.patch"');
      return reply(200, patch.diff, 'text/plain');
    }
    if (req.method !== 'POST' || endpoint !== '/api/action') return reply(404, { error: 'Page introuvable.' });
    if (!sameOrigin()) return reply(403, { error: 'Origine invalide.' });
    const body = await readBody(65_536);
    if (body === null) return reply(413, { error: 'Contenu trop long.' });
    const input = JSON.parse(body);
    const project = state.projects.find(item => item.id === input.project);
    const id = clean(input.id) || randomUUID();
    const devAction = Object.hasOwn(devActions, input.action);
    if (!devAction && !Object.hasOwn(actions, input.action)) throw new Error('Action inconnue.');
    if (!project && !['project', 'importBrand', 'chooseFolder', 'welcome', 'detectEngines', 'ollamaModels'].includes(input.action)) throw new Error('Projet introuvable.');
    const projectId = project?.id;
    const agent = project && belongs(state.agents, input.agent, projectId);
    if (devAction && !hasDev(project)) throw new Error('Cette action requiert le module Dev.');
    const handlers = devAction ? devActions : actions;
    const result = await handlers[input.action]({ input, reply, project, projectId, id, agent });
    return result ?? reply(200, { ok: true });
  } catch (error) {
    return reply(400, { error: error.message });
  }
});
if (isMain) {
  server.listen(port, auth.host, () => {
    initialize();
    console.log(auth.serverMode
      ? 'Local AI Team · mode serveur sur ' + auth.host + ':' + port + ' (HTTPS à assurer par un reverse proxy)'
      : 'Local AI Team · http://127.0.0.1:' + port);
    tick();
    setInterval(tick, 15_000).unref();
    const poll = () => {
      for (const project of state.projects) {
        if (!hasDev(project)) continue;
        void pollAutomation(project.id);
        void refreshOutcomes(project.id);
        void reviewLessons(project.id).catch(() => {});
      }
    };
    poll();
    setInterval(poll, 60_000).unref();
  });
} else {
  initialize();
}
export { server, scheduleSlot, tick, pollAutomation, capabilitiesFor };