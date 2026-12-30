import type { ActionInput, Agent, DependencyCheck, IssueRef, ObjectiveLaunch, Patch, Project, Repo, ReviewResult, SecretCheck, Services, State, Task, TestResult } from '../core/types.js';
import { mergeMemoryUse } from '../core/memory-use.js';
import { asError, errorMessage } from '../core/errors.js';
import { executeSteps, reviewDecision } from '../missions/lifecycle.js';
import { checkDependencies, describeDependencies } from './dependencies.js';
import { checkSecrets, describeSecrets } from './secrets.js';
import { canPublishUpdate } from './security-updates.js';
import { deliverLocally } from './local-repo.js';
import { detectTests } from './test-detection.js';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isMerged, modifiesCI } from './delivery.js';
import { verifyPatch } from './containers.js';
import { develop, escalatedTimeout, nextTimeoutBoost, resolveDevelopment, singleSession, review, usesNativeDevelopment } from './development.js';
import { checkoutPull } from './review-context.js';
import { autoFixEnabled, LOOPS_PER_SERIES, recordCorrection } from './correction-loops.js';
import { correctionLimit, trackBlockers } from './review-loop.js';
import { checkoutBranch, diffBytes, maxDiffBytes, prepareRevision, repoBase, revisionPattern } from './git.js';
import { checkoutIssue, commentOnPull, commitChecks, fetchPullRequest, markPullReady, matchesWorkflowIssue, postPullReview, publishDraft, pullHeadAfter, publishReview, pullBranch, requirePrivateGithubRepo, readIssue, updatePullBranch } from './github.js';

type MemoryContext = Awaited<ReturnType<Services['memoryContext']>>;
type TestReport = NonNullable<Task['tests']>[number];
type Development = Awaited<ReturnType<typeof develop>>;

/** One automatic return to the developer, kept in the history of the mission. */
interface Correction {
  loop: number;
  revision?: string;
  summary?: string;
}

/** State of a mission while its steps run: each step completes it for the following ones. */
interface MissionRun {
  task: Task;
  temporaryBases: string[];
  seed?: { path: string; sha: string; origin?: string; branch?: string };
  from: string | null;
  reached: string | null;
  currentTask(): Task | undefined;
  canceled(): boolean;
  // Set by setUp.
  project: Project;
  reviewer: Agent;
  developer: Agent | null;
  repos: Repo[];
  brief: Task;
  lead: Agent;
  dev: Agent;
  relatedMemory(files?: (string | { path: string; repo?: string })[], indexByPath?: boolean): Promise<MemoryContext>;
  // Set by prepareStep.
  previousPatches: Patch[];
  resumeReview: boolean;
  restored: boolean;
  checkpoint: boolean;
  bases: Repo[];
  // Set by developStep.
  plan: Pick<Development, 'summary' | 'lessons'> & Partial<Development>;
  patches: Patch[];
  containerOnly: boolean;
  // Set by testStep and reviewStep.
  tests: TestReport[];
  /** Why the proposal has to change before a review is worth its cost: a possible secret, or a package to replace. */
  held: string;
  pullFirst: boolean;
  opened: { url?: string; blocked?: boolean } | null;
  previousApproval: Task['review'] | null;
  result: ReviewResult;
}

const maxCheckWait = 20 * 60_000;

export function createMissions({ getState, commit, belongs, now, clean, required, modelName, scopedRepos, activeTask,
  issueVersion, nextQueueOrder, drainQueue, taskUpdate, memoryContext, mergeTrace, addJournal, addLessons, journalEntry, releaseRevisions,
  missionDir, revisionsDir, intakeDir, testDir, reserveReviewer = async () => true, releaseReviewer = () => {} }: Pick<Services, 'getState' | 'commit' | 'belongs' | 'now' | 'clean' | 'required' | 'modelName' | 'scopedRepos' | 'activeTask' | 'issueVersion' | 'nextQueueOrder' | 'drainQueue' | 'taskUpdate' | 'memoryContext' | 'mergeTrace' | 'addJournal' | 'addLessons' | 'journalEntry' | 'releaseRevisions' | 'missionDir' | 'revisionsDir' | 'intakeDir' | 'testDir'> & Partial<Pick<Services, 'reserveReviewer' | 'releaseReviewer'>>) {
  // Work branch chosen in the workflow for a repository of the mission's project ('' when none).
  function workBranchOf(task: Task, repoId: string) {
    return getState().projects.find(item => item.id === task.project)?.autonomy?.branches?.[repoId] || '';
  }
  // Keeps on the task what memory its agents received, across development steps and review.
  function recordMemory(id: string, context: MemoryContext) {
    commit(next => {
      const current = next.tasks.find(item => item.id === id);
      if (current) current.memoryUsed = mergeTrace(current.memoryUsed, context.trace);
    });
    return context;
  }
  const recordedUse = (task: Task, result: ReviewResult) => result.memoryUse?.length ? { memoryUse: mergeMemoryUse(task.memoryUse, result.memoryUse) } : {};
  function compareTask(project: Project, original: Task, input: ActionInput) {
    if (!canCompareTask(original)) throw new Error('Cette mission ne peut pas être comparée.');
    if (input.developer === original.developer || input.reviewer === original.reviewer) {
      throw new Error('Choisis un autre développeur et un autre relecteur.');
    }
    return startTask(project, { kind: 'code', developer: input.developer, reviewer: input.reviewer },
      undefined, undefined, undefined, undefined, undefined, original);
  }

  function startTask(project: Project, input: ActionInput, previous?: Task | null, sourceIssue?: IssueRef | null, automatic?: Record<string, any> | null, objective?: ObjectiveLaunch | null, draftRef?: { id: string; draft: string } | null, original?: Task | null, securityUpdate?: Record<string, any>) {
    // A pull request opened first stays open for corrections until it is merged.
    const openPull = previous?.publication?.early && !isMerged(previous);
    if (previous && (previous.status === 'canceled' || activeTask(previous) || (previous.publication && !openPull))) throw new Error('Cette mission ne peut plus être relancée.');
    const kind = previous?.kind || input.kind;
    if (!['code', 'pull'].includes(kind)) throw new Error('Type de mission invalide.');
    // A direct mission has no tech lead: one agent develops, the tests run, and a person reads the diff.
    const direct = kind === 'code' && !objective && !automatic && !original && !securityUpdate && (previous ? previous.direct === true : input.direct === 'on');
    const reviewer = direct ? undefined : belongs(getState().agents, previous?.reviewer || input.reviewer, project.id);
    const developer = belongs(getState().agents, previous?.developer || input.developer, project.id);
    if (direct && !developer) throw new Error('Choisis l’agent qui développe.');
    if (!direct && (!reviewer || (kind === 'code' && (!developer || developer.id === reviewer.id)))) throw new Error('Choisis deux agents distincts pour développer et relire, ou un relecteur pour une PR existante.');
    const reviewModel = previous?.reviewModel ?? modelName(input.reviewModel);
    const devModel = previous?.devModel ?? modelName(input.devModel);
    const lead = reviewer && { ...reviewer, model: reviewModel || reviewer.model || '' };
    const dev = developer && { ...developer, model: devModel || developer.model || '' };
    const allowed = scopedRepos(project, reviewer || developer!).filter(repo => kind === 'pull' || scopedRepos(project, developer!).some(other => other.id === repo.id));
    const requested = previous?.repos || original?.repos || Object.keys(input).filter(key => key.startsWith('repo:') && input[key] === 'on').map(key => key.slice(5));
    const repos = kind === 'pull' ? allowed.filter(repo => repo.id === (previous?.repos[0] || input.repo)) : allowed.filter(repo => requested.includes(repo.id));
    if (!repos.length || (kind === 'code' && (repos.length !== requested.length || repos.length > 6))) throw new Error('Sélectionne jusqu’à six dépôts auxquels tous les agents de la mission ont accès.');
    const number = kind === 'pull' ? required(previous?.number ?? input.number, 'Le numéro de PR', 12) : '';
    if (kind === 'pull' && !/^[1-9]\d{0,9}$/.test(number)) throw new Error('Numéro de PR invalide.');
    const source = belongs(getState().inbox, input.source, project.id);
    const confidential = Boolean(securityUpdate || previous?.confidential || original?.confidential || source?.confidential);
    const externalSecurity = confidential && (previous || original || securityUpdate || source)?.externalSecurity === true;
    if (confidential && direct) throw new Error('Une correction de sécurité demande une revue.');
    if (confidential && (kind !== 'code' || (!externalSecurity && (developer!.cli !== 'ollama' || reviewer!.cli !== 'ollama')))) {
      throw new Error('Choisis deux agents Ollama pour traiter le constat confidentiel.');
    }

    const task: import('../core/types.js').Task = {
      externalSecurity, securityUpdate: previous?.securityUpdate || securityUpdate, id: previous?.id || randomUUID(), project: project.id, kind, confidential: confidential || undefined,
      title: confidential ? 'Correction de sécurité confidentielle' : previous?.title || original?.title || (kind === 'pull' ? 'Revue de la PR #' + number : required(input.title, 'Le titre')),
      instructions: previous?.instructions ?? original?.effectiveInstructions ?? original?.instructions ?? [clean(input.instructions, 6000), source ? source.text.slice(0, 6000) : ''].filter(Boolean).join('\n\n'),
      objectiveId: previous?.objectiveId || objective?.id,
      reviewer: reviewer?.id || '', direct: direct || undefined, singleSession: (previous ? previous.singleSession : direct) || undefined, developer: developer?.id, repos: repos.map(repo => repo.id), number,
      reviewModel, devModel, reviewerModelUsed: lead?.model, developerModelUsed: dev?.model,
      autoFix: previous?.autoFix ?? original?.autoFix ?? autoFixEnabled(input),
      blockers: previous?.blockers,
      fixHistory: previous?.fixRounds! > 1 ? previous!.fixHistory : undefined,
      correctionPause: null,
      autoFixUsed: previous?.autoFixUsed || false,
      memoryUsed: previous?.memoryUsed,
      memoryUse: previous?.memoryUse,
      correctionsRequested: previous?.correctionsRequested,
      reviewRemarks: previous?.reviewRemarks,
      fileRemarks: previous?.fileRemarks,
      fixRounds: previous?.fixRounds || 0,
      correctionRounds: previous?.correctionRounds ?? previous?.fixRounds ?? 0,
      // A new pass lifts the pause: it was either allowed by a person or within the limit.
      loop: null,
      suggestionsRound: previous?.suggestionsRound || false,
      manualPull: previous?.manualPull || undefined,
      reviewRequests: previous?.reviewRequests || 0,
      retryTests: !!(previous?.retryTests && previous.patches?.length),
      retryDevelopment: kind === 'code' && !!previous?.patches?.length && !previous.retryTests,
      issue: previous?.issue || original?.issue || sourceIssue,
      comparison: previous?.comparison,
      effectiveInstructions: previous?.effectiveInstructions,
      fixedBrief: previous?.fixedBrief ?? (original?.effectiveInstructions !== undefined),
      automatic: previous?.automatic ? { ...previous.automatic, stage: 'started', detail: 'Mission relancée.' } : automatic,
      events: [...(previous?.events || []), { label: 'Mise en file', date: now() }],
      status: 'queued', date: now(), attempt: (previous?.attempt || 0) + 1,
      step: null, resumeFrom: null, pendingReview: null,
      requestedAt: previous?.requestedAt || (objective ? getState().runs.find(run => run.id === objective.id)!.objective.cycleStartedAt ||
        getState().runs.find(run => run.id === objective.id)!.date : previous?.date || now()),
      interventions: (previous?.interventions || 0) + Number(!!objective?.manual),
      blockedSince: null,
      manualRetries: previous?.manualRetries || 0,
      // A retry after a call timeout doubles the agent's timeout for this mission, up to 60 minutes.
      timeoutBoost: nextTimeoutBoost(previous),
      // The developer receives the whole review: its text, line remarks and non-blocking suggestions.
      // A pass that failed before its review still answers the last one.
      feedback: previous?.patches?.length || previous?.review ? { ...(previous.review ? { verdict: previous.review.verdict, review: previous.review.comment,
        remarksByLine: previous.review.comments, suggestions: previous.review.suggestions } : { verdict: previous.feedback?.verdict, review: previous.feedback?.review,
        remarksByLine: previous.feedback?.remarksByLine, suggestions: previous.feedback?.suggestions }), tests: previous.tests?.length ? previous.tests : previous.feedback?.tests || [],
        diffs: (previous.patches || []).map(patch => patch.diff!.slice(0, 3500)) } : previous?.feedback,
    };
    commit(next => {
      if (objective) {
        const goal = next.runs.find(run => run.id === objective.id)!.objective;
        Object.assign(goal, { task: task.id, plan: objective.plan, answer: objective.decision });
        if (objective.remember && objective.decision) {
          addJournal(next, project.id, { kind: 'decision', title: task.title, detail: objective.decision });
          const date = now();
          next.lessons.unshift({ id: randomUUID(), project: project.id, origin: task.title, status: 'accepted',
            date, text: objective.decision, decided: date, missions: [task.id],
            decision: { date, ...objective.decisionDetails } });
        }
        task.instructions += '\n\nPlan validé\n' + objective.plan + (objective.decision ? '\nDécision : ' + objective.decision : '');
        if (goal.criterion) task.instructions += '\n\nCritère de réussite de l’objectif : ' + goal.criterion;
      }
      task.order = nextQueueOrder(next);
      if (previous) Object.assign(next.tasks.find(item => item.id === task.id)!, { ...task, error: null, review: task.retryTests ? previous.review : null,
        patches: previous.patches || [], pull: null, tests: [], candidate: null, secretCheck: null, dependencyCheck: null });
      else next.tasks.unshift(task);
      if (original) {
        const patch = original.patches![0];
        const seed = { path: patch.path, sha: patch.base, origin: patch.origin, branch: patch.branch };
        task.comparison = { peer: original.id, original: original.id, base: patch.base, seed };
        belongs(next.tasks, original.id, project.id)!.comparison = { peer: task.id, original: original.id, base: patch.base };
      }
      if (draftRef) Object.assign(belongs(next.inbox, draftRef.id, project.id)!.issueDrafts!.find(item => item.id === draftRef.draft)!,
        { task: task.id, status: 'accepted', error: null });
    });
    drainQueue();
    return task.id;
  }

  // A mission goes through five steps: prepare, develop, test, review and publish. `task.step` records
  // the current one; after a restart, `task.resumeFrom` makes the mission resume there.
  async function executeTask(task: Task) {

    const run = { task, temporaryBases: [], seed: task.comparison?.seed, from: task.resumeFrom || null,
      // Furthest step reached in this attempt, so a pause resumes there instead of from scratch.
      reached: null } as unknown as MissionRun;
    const currentTask = () => belongs(getState().tasks, task.id, task.project);
    const canceled = () => {
      const current = currentTask();
      return !current || current.status === 'canceled';
    };
    Object.assign(run, { currentTask, canceled });
    try {
      setUp(run);
      await executeSteps(run, {
        sample: runSample, pull: reviewExistingPull, prepare: prepareStep, develop: developStep,
        test: testStep, review: reviewStep, publish: publishStep,
      });
    } catch (caught) {
      const error = asError(caught);
      if (canceled()) return;
      const waiting = error.quota || error.daily;
      if (waiting) {
        taskUpdate(task.id, { status: 'queued', error: null, waiting, resumeReview: run.reached === 'tested',
          developmentProgress: run.reached ? null : error.progress || null, step: null, pendingReview: null });
        return;
      }
      // On an open PR the developer may set the remarks aside: its answer goes on the PR and the mission
      // returns to its last review and tests instead of failing.
      if (error.noChange && task.publication?.early && task.patches?.length && !task.patches.some(patch => patch.oversized || patch.unfinished) && task.feedback) {
        const url = task.publication.links[task.patches[0].id];
        await commentOnPull(url, '**Réponse du développeur · aucune modification**\n\n' + (error.explanation || error.message),
          '<!-- local-ai-team-answer:' + task.id + ':' + task.attempt + ' -->').catch(() => {});
        const { verdict, review: comment, remarksByLine, suggestions, tests } = task.feedback;
        taskUpdate(task.id, { status: verdict === 'changes' ? 'changes' : 'ready', error: null, tests: tests || [], candidate: randomUUID(), step: null, pendingReview: null,
          review: verdict ? { verdict, comment, comments: remarksByLine || [], suggestions: suggestions || [] } : null });
        commit(next => {
          const current = belongs(next.tasks, task.id, task.project);
          if (current?.automatic) Object.assign(current.automatic, { stage: 'draft', detail: 'Le développeur n’a rien modifié et a répondu sur la PR.' });
        });
        return;
      }
      // Work stopped by the step limit is kept, so a retry continues it instead of starting over.
      taskUpdate(task.id, { status: 'failed', error: error.message.slice(0, 900), developmentProgress: !run.reached && error.progress ? error.progress : null,
        step: null, pendingReview: null });
      if (!task.confidential) journalEntry(task.project, { kind: 'failure', attention: true, path: 'mission/' + task.project + '/' + task.id, title: '« ' + (getState().tasks.find(item => item.id === task.id)?.title || task.title) + ' » a échoué', detail: error.message.slice(0, 300) });
    } finally {
      if (canceled()) {
        const current = currentTask();
        if (current?.comparison?.seed) taskUpdate(task.id, { comparison: { ...current.comparison, seed: undefined } });
        releaseRevisions([...(current?.patches || []), run.seed].filter(item => item !== undefined));
      }
      await Promise.all(run.temporaryBases.map(path => rm(path, { recursive: true, force: true }).catch(() => {})));
    }
  }

  // Checks the team and its access, then marks the mission as started.
  function setUp(run: MissionRun) {
    const { task, from } = run;
    const project = getState().projects.find(item => item.id === task.project);
    const reviewer = belongs(getState().agents, task.reviewer, task.project)!;
    const developer = task.kind === 'code' ? belongs(getState().agents, task.developer, task.project) : null;
    if (!project || (!reviewer && !task.direct) || (task.kind === 'code' && !developer)) throw new Error('Le projet ou les agents de la mission sont introuvables.');
    if (task.confidential && !task.externalSecurity && (developer?.cli !== 'ollama' || reviewer.cli !== 'ollama')) {
      throw new Error('Les agents d’une correction confidentielle doivent utiliser Ollama.');
    }
    const allowed = scopedRepos(project, task.direct ? developer! : reviewer).filter(repo => !developer || scopedRepos(project, developer).some(other => other.id === repo.id));
    const repos = allowed.filter(repo => task.repos.includes(repo.id));
    if (repos.length !== task.repos.length) throw new Error('Un dépôt en attente est devenu inaccessible aux agents.');
    const brief = { ...task };
    const relatedMemory: MissionRun['relatedMemory'] = async (files, indexByPath = false) => {
      const context = await memoryContext(project.id, [brief.title, brief.instructions].join(' '), repos, files, indexByPath, [developer!, reviewer].filter(Boolean), task.id);
      recordMemory(task.id, context);
      return context;
    };
    Object.assign(run, { project, reviewer, developer, repos, brief, relatedMemory,
      lead: { ...reviewer, model: task.reviewerModelUsed },
      dev: developer && escalatedTimeout(resolveDevelopment(singleSession(task, { ...developer, model: task.developerModelUsed }), repos.length), task.timeoutBoost) });
    const tested = ['test', 'review', 'publish'].includes(from!);
    taskUpdate(task.id, { status: task.kind === 'pull' ? 'reviewing' : tested || task.retryTests || task.resumeReview ? 'testing' : 'building',
      step: from || (task.resumeReview ? 'review' : task.retryTests ? 'test' : 'prepare'), resumeFrom: null,
      waiting: null, resumeReview: false, developmentProgress: null, startedAt: now() });
  }

  async function runSample({ task, repos }: { task: Task; repos: Repo[] }) {
    await new Promise(done => setTimeout(done, 550));
    const diff = 'diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n # Running Coach\n+Afficher la prochaine séance depuis le tableau de bord.\n';
    taskUpdate(task.id, {
      status: 'ready', step: null, summary: 'Exemple de changement proposé.', review: { verdict: 'ready', comment: 'Exemple de revue. Vérifier le comportement lorsque le planning est vide.' },
      ...(task.kind === 'pull' ? { pull: { name: repos[0].name, sha: 'exemple', diff, number: task.number } } : { patches: repos.map(repo => ({ id: repo.id, name: repo.name, sha: 'exemple', diff, branch: 'main' })) }),
    });
  }

  // Review of a pull request someone else opened: nothing is developed or published here.
  async function reviewExistingPull({ task, from, project, reviewer, repos, brief, lead, relatedMemory, temporaryBases }: { task: Task; from: string | null; project: Project; reviewer: Agent; repos: Repo[]; brief: Task; lead: Agent; relatedMemory: MissionRun['relatedMemory']; temporaryBases: string[] }) {
    const { number } = task;
    const repo = repos[0];
    const pull = await fetchPullRequest(repo, number);
    const recordedTest = getState().tasks.filter(item => item.project === project.id && item.kind === 'code')
      .sort((a, b) => b.date.localeCompare(a.date))
      .map(item => {
        const patch = item.patches?.find(entry => entry.id === repo.id && entry.sha === pull.sha && entry.origin === pull.origin);
        return patch && item.tests?.find(test => test.sha === patch.sha && test.repo === patch.name);
      }).find(Boolean);
    const evidence = recordedTest ? [recordedTest] : [];
    const saved = from === 'publish' && task.pull?.sha === pull.sha ? task.pendingReview : null;
    taskUpdate(task.id, { pull, tests: evidence, title: '#' + number + ' · ' + pull.title, step: saved ? 'publish' : 'review' });
    let result = saved;
    if (!result) {
      // Without its sources (network, rights), the pull request is still reviewed on its diff: its path is null.
      const path = await checkoutPull(pull, intakeDir).catch(() => null);
      if (path) temporaryBases.push(path);
      result = await review({ ...brief, pull, tests: evidence, memory: await relatedMemory(pull.files) }, lead, [{ ...pull, path }]);
      taskUpdate(task.id, { step: 'publish', pendingReview: result, ...recordedUse(task, result) });
    }
    saveHandoff(task, '', result);
    taskUpdate(task.id, { review: result, status: 'ready', step: null, pendingReview: null });
    journalEntry(project.id, { kind: 'review', agent: reviewer.id, title: 'PR #' + number + ' relue par ' + reviewer.name, detail: pull.title, links: [pull.url].filter(Boolean) },
      result.lessons, { agent: reviewer.id, origin: task.title, repo: repo.id, missions: [task.id] });
  }

  const changedFiles = (patches: Patch[]) => patches.flatMap(patch => (patch.files || []).map((path: string) => ({ repo: patch.id, path })));

  // Decides what can be reused from earlier passes, reads the issue and checks out the bases.
  async function prepareStep(run: MissionRun) {
    const { task, from, seed, repos, brief, canceled, currentTask, temporaryBases } = run;
    let previousPatches = task.patches || [];
    // Tests and review of an interrupted mission apply to the revision it had already saved.
    let restored = ['test', 'review', 'publish'].includes(from!) && previousPatches.length > 0;
    let resumeReview = Boolean((task.resumeReview || ['review', 'publish'].includes(from!)) && previousPatches.length &&
      previousPatches.every(patch => task.tests?.some(test => test.sha === patch.sha && test.repo === patch.name)));
    // Someone may have pushed on the open PR since (e.g. « Update branch » on GitHub): the correction
    // then starts from that head, otherwise it could not be pushed without discarding their commits.
    let pullHead = null;
    if (task.publication?.early && previousPatches.length === 1) {
      pullHead = await pullHeadAfter(previousPatches[0].path, task.publication.links[previousPatches[0].id], task.publication.sha);
      if (canceled()) return false;
      if (pullHead && restored && pullHead.sha === previousPatches[0].sha) {
        // The service stopped between pushing this revision and recording it.
        taskUpdate(task.id, { publication: { ...currentTask()!.publication, sha: pullHead.sha, answering: pullHead.sha } });
        pullHead = null;
      } else if (pullHead) {
        restored = false;
        resumeReview = false;
        taskUpdate(task.id, { publication: { ...currentTask()!.publication, sha: pullHead.sha } });
      }
    }
    let checkpoint = Boolean(!pullHead && (restored || (!task.retryDevelopment && (task.objectiveId || task.retryTests || resumeReview))) && previousPatches.length);
    if (task.issue && !task.fixedBrief) {
      const issue = await readIssue(task.issue.origin, task.issue.number);
      if (canceled()) return false;
      if (issue.state !== 'open') throw new Error('L’issue GitHub est fermée.');
      if (task.automatic && !matchesWorkflowIssue(issue, task.automatic.label)) throw new Error('L’issue ne remplit plus les conditions de prise en charge.');
      brief.instructions = [issue.body, brief.instructions].filter(Boolean).join('\n\n');
      const version = issueVersion(issue);
      if (task.comparison && version !== task.issue.version) throw new Error('Le brief GitHub a changé depuis la proposition de départ.');
      if (previousPatches.length && version !== task.issue.version) {
        checkpoint = false;
        restored = false;
        resumeReview = false;
        delete brief.developmentProgress;
        taskUpdate(task.id, { status: 'building', step: 'prepare', patches: [], retryTests: false, retryDevelopment: false, review: null });
        releaseRevisions(previousPatches);
        previousPatches = [];
      }
      taskUpdate(task.id, { issue: { ...task.issue, version } });
    }
    if (canceled()) return false;
    if (task.issue) taskUpdate(task.id, { effectiveInstructions: brief.instructions });
    const bases = [];
    if (!checkpoint) {
      if (previousPatches.length) brief.instructions += '\n\nCorrige la proposition existante selon les retours de revue et de test. Conserve les changements déjà réalisés qui ne demandent pas de correction.';
      if (previousPatches.some(patch => patch.unfinished)) brief.instructions += '\n\nCette proposition est un développement interrompu. Continue-le sans refaire ce qui est déjà écrit. S’il est complet, vérifie-le et réponds sans rien modifier.';
      const size = diffBytes(previousPatches);
      if (size > maxDiffBytes / 2) brief.instructions += '\n\nLe diff cumulé avec la base fait ' + size + ' octets et ne doit pas dépasser ' + maxDiffBytes + '.' +
        (size > maxDiffBytes ? ' Réduis-le sans retirer ce que demande la mission : code dupliqué, fichiers générés, modifications hors périmètre.' : '');
      // After an approval with suggestions, the developer applies them like an author answering a review.
      if (previousPatches.length && task.feedback?.verdict === 'ready') brief.instructions += '\n\nLe tech lead a validé la proposition avec des suggestions non bloquantes et des remarques par ligne. Applique celles qui sont pertinentes. Pour chacune que tu écartes, explique pourquoi dans ton résumé.';
      for (const repo of repos) {
        const previous = previousPatches.find(patch => patch.id === repo.id);
        if (previous) {
          // On a pull request opened first, the correction extends the published commit so it can be pushed on top,
          // even when the previous pass failed its tests and was never pushed.
          if (pullHead) {
            bases.push({ ...repo, path: previous.path, originalBase: pullHead.base, commitParent: pullHead.sha,
              revision: { sha: pullHead.sha, origin: previous.origin, branch: previous.branch } });
            continue;
          }
          bases.push({ ...repo, path: previous.path, originalBase: previous.base, ...(task.publication?.early ? { commitParent: task.publication.sha } : {}),
            revision: { sha: previous.sha, origin: previous.origin, branch: previous.branch } });
          continue;
        }
        if (seed) {
          bases.push({ ...repo, path: seed.path, revision: { sha: seed.sha, origin: seed.origin, branch: seed.branch } });
          continue;
        }
        // The work branch set in the workflow is where the mission starts and where its proposal is aimed.
        const workBranch = workBranchOf(task, repo.id);
        const base = task.issue ? await checkoutIssue(repo, task.issue, intakeDir, workBranch) : await checkoutBranch(repo, intakeDir, workBranch);
        if (base.path !== repo.path) temporaryBases.push(base.path);
        bases.push(base);
      }
    }
    Object.assign(run, { previousPatches, resumeReview, restored, checkpoint, bases });
  }

  // Produces the revision to test, or reuses the saved one.
  async function developStep(run: MissionRun) {
    const { task, seed, brief, dev, repos, bases, checkpoint, previousPatches, relatedMemory, canceled, currentTask } = run;
    if (canceled()) return false;
    const previousFiles = changedFiles(previousPatches);
    const developmentMemory = (files = previousFiles, indexByPath = false) => relatedMemory(files, indexByPath);
    // A revision that cannot be tested yet is kept, so a retry continues it instead of starting over.
    const keep = (patches: Patch[], summary: string, flags = {}) => {
      if (seed || canceled()) return releaseRevisions(patches);
      taskUpdate(task.id, { patches: patches.map(patch => ({ ...patch, ...flags })), summary, tests: [], candidate: null, retryDevelopment: true });
      releaseRevisions(previousPatches);
    };
    if (!checkpoint) taskUpdate(task.id, { step: 'develop' });
    const plan = checkpoint ? { summary: task.summary, lessons: task.developmentLessons || [] }
      : await develop(usesNativeDevelopment(dev, bases.length) ? brief : { ...brief, memory: await developmentMemory() },
        bases, dev, task.feedback, developmentMemory).catch(async error => {
        // An interrupted development the agent finds complete goes on to its tests and review.
        if (error.noChange && previousPatches.some(patch => patch.unfinished)) {
          return { bases: await Promise.all(bases.map(repoBase)), changes: [], summary: error.explanation || task.title, lessons: [] };
        }
        if (error.unfinished && !seed && !canceled()) {
          const patches = await prepareRevision(task, error.unfinished, revisionsDir).catch(failure => failure.oversized || []);
          if (patches.length) {
            keep(patches, error.unfinished.summary, { unfinished: true });
            if (!error.quota && !error.daily) error.message = error.message.replace(/\.?$/, '.') + ' Le travail est conservé : relance la mission pour le continuer.';
          }
        }
        throw error;
      });
    if (canceled()) return false;
    const patches = 'bases' in plan ? await prepareRevision(task, plan, revisionsDir).catch(error => {
      if (!error.oversized) throw error;
      keep(error.oversized, plan.summary);
      throw error;
    }) : task.patches;
    if (canceled()) {
      if (!checkpoint) releaseRevisions(patches);
      return false;
    }
    const containerOnly = checkpoint
      ? task.containerOnlyTests === true
      : dev.cli === 'claude' && usesNativeDevelopment(dev, repos.length);
    const resumedAt = run.from === 'publish' ? 'publish' : 'review';
    taskUpdate(task.id, { status: 'testing', step: run.resumeReview ? resumedAt : 'test', error: null, patches, summary: plan.summary,
      developmentLessons: plan.lessons, retryDevelopment: false, containerOnlyTests: containerOnly });
    if (seed) {
      taskUpdate(task.id, { comparison: { ...currentTask()!.comparison, seed: undefined } });
      releaseRevisions([seed]);
    }
    if (!checkpoint) releaseRevisions(previousPatches);
    Object.assign(run, { plan, patches, containerOnly });
  }

  // A repository without test command gets the one its files reveal, saved for the next missions
  // and editable in « Tests et CI ». Nothing is overwritten if a person configured the tests meanwhile.
  async function detectedTests(project: Project, repo: Repo, patch: Patch) {
    if (!repo) return undefined;
    const detected = await detectTests(patch.path, patch.sha, { trusted: Boolean(repo.created) }).catch(() => null);
    if (!detected) return repo.test;
    let saved = false;
    commit(next => {
      const current = belongs(next.repos, repo.id, project.id);
      if (!current || current.test?.command) return;
      current.test = detected;
      saved = true;
    });
    if (saved) journalEntry(project.id, { kind: 'decision', title: 'Tests détectés pour ' + repo.name + ' : ' + detected.command,
      detail: 'D’après ' + detected.detected + (detected.mode === 'local' ? ', sur cette machine.' : ', dans un conteneur ' + detected.image + ' sans réseau.') +
        (detected.missing ? ' ' + detected.missing + ' n’est pas installé ici : mieux vaut l’installer, puis repasser les tests sur cette machine.' : '') +
        ' Modifiable dans Dépôts → Tests et CI.' });
    return saved ? detected : belongs(getState().repos, repo.id, project.id)?.test;
  }

  const searchSecrets = (patches: Patch[]) => checkSecrets(patches, id => getState().repos.find(repo => repo.id === id)?.allowedSecrets || []);
  // A secret found, or a search that did not finish, counts as a failed test: nothing is published. A
  // finished search adds nothing here, so it never passes for a test of the code.
  function secretReports(check: SecretCheck, patches: Patch[]): TestReport[] {
    if (check.state === 'clean') return [];
    if (check.state === 'failed') return patches.map(patch => ({ repo: patch.name, sha: patch.sha, source: 'secrets', state: 'failed', infrastructure: true,
      note: 'La recherche de secrets n’a pas abouti : rien ne sera publié avant qu’elle réussisse.', output: check.error }));
    return patches.filter(patch => check.findings.some(item => item.repo === patch.id)).map(patch => ({ repo: patch.name, sha: patch.sha, source: 'secrets', state: 'failed',
      note: 'Secret possible dans les lignes ajoutées. Lis cette valeur dans une variable d’environnement ou un fichier ignoré par Git, sans l’écrire dans le dépôt.',
      output: describeSecrets(check.findings.filter(item => item.repo === patch.id)) }));
  }

  // A strictly local mission never names its packages to a public service.
  const searchDependencies = (task: Task, patches: Patch[]) => {
    const repo = (id: string) => getState().repos.find(item => item.id === id);
    return checkDependencies(patches, { allowed: id => repo(id)?.allowedDependencies || [],
      online: id => repo(id)?.dependencyCheck !== 'off' && !(task.confidential && !task.externalSecurity) });
  };
  function dependencyReports(check: DependencyCheck, patches: Patch[]): TestReport[] {
    return patches.map(patch => {
      const findings = check.findings.filter(item => item.repo === patch.id);
      const report = { repo: patch.name, sha: patch.sha, source: 'dependencies' };
      if (check.state === 'failed') return { ...report, state: 'failed', infrastructure: true, output: check.error,
        note: 'Le contrôle des dépendances n’a pas abouti : elles n’ont pas été installées et les tests n’ont pas été lancés.' };
      if (!findings.length) return { ...report, state: 'skipped', note: 'Tests non lancés : une dépendance d’un autre dépôt de la mission est à corriger.' };
      return { ...report, state: 'failed', output: describeDependencies(findings),
        note: 'Dépendance à corriger avant de l’installer : les tests n’ont pas été lancés. Vérifie le nom et la version, prends une version corrigée ou un autre paquet connu, ou fais sans. Mets aussi le fichier de verrouillage à jour s’il existe.' };
    });
  }

  async function testStep(run: MissionRun) {
    const { task, project, repos, patches, containerOnly, resumeReview, canceled } = run;
    const tests = resumeReview ? task.tests!.filter(test => test.source !== 'secrets') : [];
    // Before the tests, since they install what the proposal declares.
    const dependencyCheck = resumeReview ? task.dependencyCheck : await searchDependencies(task, patches);
    if (canceled()) return false;
    const unsafe = !resumeReview && dependencyCheck && dependencyCheck.state !== 'clean';
    if (unsafe) tests.push(...dependencyReports(dependencyCheck, patches));
    for (const patch of resumeReview || unsafe ? [] : patches) {
      const configuredRepo = repos.find(repo => repo.id === patch.id);
      const config = configuredRepo?.test?.command ? configuredRepo.test : await detectedTests(project, configuredRepo!, patch);
      tests.push({ repo: patch.name, sha: patch.sha, ...await verifyPatch(patch, config, testDir, { containerOnly }) });
      if (canceled()) return false;
      taskUpdate(task.id, { tests: [...tests] });
    }
    // Last, so that these reports never stand for the tests of an interrupted mission.
    const secretCheck = await searchSecrets(patches);
    if (canceled()) return false;
    tests.push(...secretReports(secretCheck, patches));
    run.held = secretCheck.state === 'found' ? 'secret possible' : dependencyCheck?.state === 'found' ? 'dépendance à corriger' : '';
    run.reached = 'tested';
    taskUpdate(task.id, { secretCheck, dependencyCheck, tests: [...tests], ...(resumeReview ? {} : { step: 'review' }) });
    run.tests = tests;
  }

  async function reviewStep(run: MissionRun) {
    const { task, project, brief, lead, plan, patches, tests, checkpoint, resumeReview, relatedMemory, canceled, repos } = run;
    // In the draft workflow the developer opens the pull request as soon as the tests pass, and the
    // tech lead reviews it there, like in a team. CI changes still go through manual validation.
    const pullFirst = !task.comparison && (task.automatic?.mode === 'draft' || task.publication?.early) && task.kind === 'code' && patches.length === 1 && !task.confidential &&
      !patches[0].files.some(modifiesCI) && !tests.some(test => test.state === 'failed');
    const opened = pullFirst ? await openPullFirst(project, task.id, patches[0], plan.summary, tests) : null;
    if (canceled()) return false;
    // Without a passing local test, the configured GitHub checks of the pushed commit stand in for them,
    // and the tech lead reviews with their result.
    const requiredChecks = repos.find(repo => repo.id === patches[0]?.id)?.test?.checks || [];
    if (opened?.url && requiredChecks.length && !tests.some(test => test.sha === patches[0].sha && test.state === 'passed')) {
      taskUpdate(task.id, { status: 'testing' });
      tests.push({ repo: patches[0].name, sha: patches[0].sha, source: 'github', ...await pullChecks(patches[0], requiredChecks, canceled) });
      if (canceled()) return false;
      taskUpdate(task.id, { tests: [...tests] });
    }
    const previousApproval = checkpoint && task.retryTests && task.review?.verdict === 'ready' ? task.review : null;
    // A review received before a restart is published without asking the tech lead again.
    const saved = run.from === 'publish' && resumeReview ? task.pendingReview : null;
    // Nobody reviews a direct mission: its tests decide, then a person reads the diff.
    // A proposal holding a possible secret or an unsafe package goes back to the developer before costing a review.
    let result = task.direct || run.held ? { verdict: 'ready', comment: '', comments: [], suggestions: [], blockers: [], lessons: [], consulted: [] } as ReviewResult : previousApproval || saved;
    if (!result) {
      // In the workflow, the tech lead is reserved only now: it may be reviewing another developer's mission.
      if (!await reserveReviewer(task, canceled, () => taskUpdate(task.id, { awaitingReview: true }))) return false;
      try {
        taskUpdate(task.id, { status: 'reviewing', awaitingReview: null });
        const openPoints = (task.blockers || []).filter(point => point.status !== 'resolved').map(({ id, text }) => ({ id, text }));
        result = await review({ ...brief, tests, openPoints, memory: await relatedMemory(changedFiles(patches)) }, lead, patches);
      } finally {
        releaseReviewer(task);
      }
    }
    if (canceled()) return false;
    taskUpdate(task.id, { step: 'publish', pendingReview: run.held ? null : result, ...recordedUse(task, result) });
    Object.assign(run, { pullFirst, opened, previousApproval, result });
  }

  // Publishes the review on the pull request if any, records the outcome and chains what follows.
  async function publishStep(run: MissionRun) {
    const { task, project, reviewer, developer, repos, plan, patches, tests, checkpoint, resumeReview, restored,
      pullFirst, opened, previousApproval, result, currentTask } = run;
    const pullUrl = opened?.url || null;
    const unreviewed = task.direct || run.held;
    saveHandoff(task, plan.summary, result, run.held);
    const failedTests = tests.filter(test => test.state === 'failed');
    const status = failedTests.length ? 'changes' : result.verdict;
    // An approval that no passing test backs, local or on GitHub, is not presented as ready to merge.
    const unverified = status === 'ready' && patches.some(patch => !tests.some(test => test.sha === patch.sha && test.state === 'passed'));
    const retryTests = result.verdict === 'ready' && failedTests.length > 0 && failedTests.every(test => test.infrastructure);
    const rounds = task.fixRounds || 0;
    const settings = getState().projects.find(item => item.id === project.id) ?? project;
    const maxLoops = Math.min(LOOPS_PER_SERIES, correctionLimit({ maxCorrections: settings.maxCorrections ?? LOOPS_PER_SERIES }));
    // On a PR opened first, an approval that still carries suggestions or line remarks gets one
    // suggestions pass before a person reviews it if the workflow asks for it, within the same budget of correction passes.
    const polishing = Boolean(settings.autonomy?.polish) && pullFirst && status === 'ready' && task.autoFix && !task.suggestionsRound && rounds < maxLoops &&
      (result.suggestions?.length > 0 || result.comments?.length > 0);
    // A correction whose tests fail is not pushed, but it still counts as a loop.
    const needsCorrection = status === 'changes' && !retryTests && task.autoFix;
    const decision = reviewDecision(needsCorrection, polishing, rounds, maxLoops);
    const correcting = decision === 'correct';
    const paused = decision === 'human';
    // What each loop of the current series corrected. A review asked again replaces its entry.
    const previousCorrections = (task.fixHistory || []).filter((entry: Correction) => entry.loop <= rounds);
    const revision = patches.map(patch => patch.sha).join(',');
    const sameCorrection = previousCorrections.find((entry: Correction) => entry.loop === rounds && entry.revision === revision);
    const { loopLog } = recordCorrection({ loops: rounds, loopLog: [], loopLogged: sameCorrection?.revision }, plan.summary, revision);
    const fixHistory = rounds && !task.resumeReview && loopLog.length
      ? [...previousCorrections.filter((entry: Correction) => entry.loop !== rounds), { loop: rounds, summary: loopLog[0], revision }]
      : previousCorrections;
    const correctionPause = paused ? { date: now(), loops: rounds, corrections: fixHistory,
      remaining: [...failedTests.map(test => 'Tests en échec : ' + test.repo),
        ...(result.comments || []).map(item => item.path + ':' + item.line + ' — ' + item.body),
        String(result.comment || '').slice(0, 2000)].filter(Boolean) } : null;
    const pullOutcome = pullUrl ? await reviewOnPull(task, pullUrl, patches[0], result, status === 'ready' && !polishing, reviewer, unverified) : null;
    // The mission may have been stopped while the review was being posted.
    if (run.canceled()) return false;
    taskUpdate(task.id, { review: unreviewed ? null : result, status, retryTests, unverified, fixHistory, correctionPause, candidate: randomUUID(), step: null, pendingReview: null,
      loop: paused ? { state: 'paused', date: correctionPause!.date, rounds, limit: maxLoops } : null,
      ...(previousApproval || run.held ? {} : { blockers: trackBlockers(task.blockers, result, failedTests.filter(test => !test.infrastructure)) }),
      ...(previousApproval || unreviewed ? {} : { reviewed: patches.map(({ id, sha, base }) => ({ id, sha, base })) }) });
    if (opened?.blocked) {
      commit(next => {
        const current = belongs(next.tasks, task.id, task.project);
        if (current?.automatic?.policy === task.automatic.policy) Object.assign(current!.automatic, { stage: 'blocked',
          detail: 'L’issue a été modifiée ou ne remplit plus les conditions de prise en charge : la PR n’a pas été ouverte.' });
      });
    }
    if (pullUrl) {
      const detail = pullOutcome?.error ? 'Revue non publiée sur la PR : ' + pullOutcome.error
        : polishing ? 'Le tech lead a validé la PR avec des suggestions. Le développeur les traite avant ta revue.'
        : status === 'ready' && unverified ? 'Le tech lead a validé la PR, mais aucun test ne l’a vérifiée : elle reste en brouillon. Vérifie-la avant de fusionner.'
        : status === 'ready' ? 'Le tech lead a validé la PR : elle est prête pour ta revue.'
        : correcting ? 'Le tech lead demande des corrections sur la PR. Le développeur les prépare.'
        : paused ? 'Pause après ' + rounds + ' boucles de correction sans validation : la PR attend ton intervention.'
        : 'Le tech lead demande encore des corrections : la PR attend ton intervention.';
      commit(next => {
        const current = belongs(next.tasks, task.id, task.project);
        if (current?.automatic?.policy !== task.automatic.policy) return;
        Object.assign(current!.automatic, { stage: correcting ? 'started' : 'draft', detail });
        if (!correcting && !task.confidential) addJournal(next, project.id, { kind: 'review', agent: reviewer.id, repo: patches[0].id, attention: true,
          path: 'mission/' + project.id + '/' + task.id, title: (status === 'ready' ? (unverified ? 'PR validée sans test · ' : 'PR prête pour ta revue · ') : 'PR en attente de ton intervention · ') + task.title,
          links: [pullUrl] });
      });
    }
    commit(next => {
      if (!task.confidential) addJournal(next, project.id, { kind: 'mission', agent: developer!.id, title: '« ' + task.title + ' » ' +
        (status === 'ready' ? (unverified ? (task.direct ? 'à vérifier, sans test' : 'validée sans test') : 'prête à valider') : retryTests ? 'en attente des tests' : paused ? 'en pause après ' + rounds + ' boucles' : 'renvoyée en correction') +
        (previousApproval ? '' : ' (' + developer!.name + (run.held ? ', ' + run.held + ')' : task.direct ? ', sans revue)' : ' → ' + reviewer.name + ')')), detail: plan.summary.slice(0, 400), repo: repos.length === 1 ? repos[0].id : undefined,
        attention: paused || (status === 'ready' && !task.automatic), path: 'mission/' + project.id + '/' + task.id });
      const source = { origin: task.title, repo: repos.length === 1 ? repos[0].id : undefined, files: patches.flatMap(patch => patch.files || []), missions: [task.id] };
      // Lessons already recorded are not added twice.
      if (!task.confidential && (!checkpoint || resumeReview || restored)) addLessons(next, project.id, plan.lessons, { ...source, agent: developer!.id });
      if (!task.confidential && !previousApproval && !unreviewed) addLessons(next, project.id, result.lessons, { ...source, agent: reviewer.id });
    });
    const goal = getState().runs.find(item => item.id === task.objectiveId)?.objective;
    if (status === 'ready' && task.securityUpdate && !currentTask()!.comparison) {
      const current = currentTask()!;
      const mayWrite = () => {
        const latest = currentTask();
        return latest?.status === 'ready' && latest.candidate === current.candidate && !latest.comparison &&
          latest.patches!.length === 1 && canPublishUpdate(getState(), latest, latest.patches![0]);
      };
      try {
        if (unverified || !mayWrite()) throw new Error('Validation manuelle requise. Vérifie les tests, les fichiers de dépendances et la planification.');
        await sendTask(project, current, { approved: 'on', revision: current.candidate,
          text: 'Mise à jour des dépendances après analyse Dependabot. Vérifier la compatibilité et la CI avant fusion.' }, { mayWrite });
      } catch (error) {
        taskUpdate(task.id, { error: errorMessage(error) });
      }
    }
    if (status === 'ready' && goal?.mode === 'draft' && !currentTask()!.comparison) {
      const current = getState().tasks.find(item => item.id === task.id)!;
      try {
        if (patches.some(patch => patch.files.some(modifiesCI))) throw new Error('Valide manuellement la modification de la CI.');
        if (unverified) throw new Error('Aucun test n’a vérifié cette proposition : valide-la manuellement.');
        await sendTask(project, current, { approved: 'on', revision: current.candidate, text: plan.summary + '\n\n' + result.comment });
      } catch (error) {
        taskUpdate(task.id, { error: errorMessage(error) });
      }
    }
    if (correcting) {
      const current = getState().tasks.find(item => item.id === task.id)!;
      startTask(project, {}, { ...current, autoFixUsed: true, fixRounds: rounds + 1, correctionRounds: (current.correctionRounds || 0) + 1, suggestionsRound: current.suggestionsRound || polishing });
    }
  }

  // Opens the draft pull request for the first tested revision, or pushes a correction onto it.
  async function openPullFirst(project: Project, taskId: string, patch: Patch, summary: string, tests: NonNullable<Task['tests']>) {
    const task = getState().tasks.find(item => item.id === taskId)!;
    // GitHub writes stop if the workflow is paused or changed, or the mission was canceled or restarted.
    // A pass you asked for on an open PR (manualPull) only stops if the mission was canceled or restarted.
    const mayWrite = () => {
      const current = getState().tasks.find(item => item.id === taskId);
      if (!current || current.status === 'canceled' || current.attempt !== task.attempt) return false;
      if (current.manualPull) return true;
      const config = getState().projects.find(item => item.id === task.project)?.autonomy;
      if (current.comparison) return false;
      return Boolean(config && !config.paused && ['draft', 'merge'].includes(config.mode) && config.id === current.automatic?.policy && config.repos.includes(patch.id));
    };
    if (!mayWrite()) throw new Error('Le workflow a été mis en pause ou modifié avant l’ouverture de la PR.');
    // The issue may have been assigned or edited during development: nothing is published then.
    if (!task.manualPull && task.issue) {
      const issue = await readIssue(task.issue.origin, task.issue.number);
      if (!matchesWorkflowIssue(issue, task.automatic?.label) || issueVersion(issue) !== task.issue.version) return { blocked: true };
    }
    const publication = task.publication;
    if (publication?.early) {
      if (publication.sha !== patch.sha) {
        await updatePullBranch(patch, publication.branch, publication.sha, mayWrite);
        taskUpdate(taskId, { publication: { ...publication, sha: patch.sha, answering: patch.sha } });
      }
      // The developer answers the review in the PR conversation, with what changed and what was set aside.
      // The marker keeps a resumed mission from posting the answer twice.
      if (publication.sha !== patch.sha || publication.answering === patch.sha) {
        await commentOnPull(publication.links[patch.id], '**Réponse du développeur · ' + patch.sha.slice(0, 7) + '**\n\n' + summary,
          '<!-- local-ai-team-answer:' + taskId + ':' + patch.sha + ' -->').catch(() => {});
        const { answering, ...answered } = getState().tasks.find(item => item.id === taskId)!.publication;
        taskUpdate(taskId, { publication: answered });
      }
      return { url: publication.links[patch.id] };
    }
    const testLines = tests.map(test => '- ' + test.repo + ' · ' + ({ passed: 'tests réussis', skipped: 'tests non configurés', failed: 'tests en échec' })[test.state] +
      (test.command ? ' (`' + test.command + '`)' : ''));
    const text = [summary, '### Tests', testLines.join('\n') || '- Aucun test configuré.', task.issue ? 'Closes #' + task.issue.number : '',
      '_PR ouverte par le développeur de Local AI Team. Le tech lead la relit ici avant de la passer en revue._'].filter(Boolean).join('\n\n');
    const url = await publishDraft(task, patch, text, { draft: true, mayWrite, workBranch: workBranchOf(task, patch.id) });
    taskUpdate(taskId, { publication: { text, links: { [patch.id]: url }, draft: true, state: 'done', early: true, branch: pullBranch(task, patch.sha), sha: patch.sha } });
    commit(next => {
      const current = belongs(next.tasks, taskId, task.project);
      if (current?.automatic) current.automatic.detail = 'PR ouverte en brouillon. Revue du tech lead en cours.';
      if (!task.confidential) addJournal(next, project.id, { kind: 'publication', repo: patch.id, title: 'PR ouverte en brouillon pour « ' + task.title + ' »', links: [url] });
    });
    return { url };
  }

  // Polls the configured checks of the pushed commit. Sleep does not count: the delay runs between polls.
  async function pullChecks(patch: Patch, names: string[], canceled: () => boolean): Promise<TestResult> {
    const poll = Number(process.env.LOCAL_AI_TEAM_CHECK_POLL_MS) || 20_000;
    for (let waited = 0; ; waited += poll) {
      let checks;
      try {
        checks = await commitChecks(patch.origin!, patch.sha, names);
      } catch (error) {
        return { state: 'skipped', note: 'Contrôles GitHub illisibles : ' + String(errorMessage(error)).slice(0, 200) };
      }
      if (checks.state === 'passed') return { state: 'passed', note: 'Contrôles GitHub réussis : ' + names.join(', ') + '.' };
      if (checks.state === 'failed') return { state: 'failed', note: 'Contrôle GitHub en échec : ' + checks.names!.join(', ') + '.', output: checks.output };
      if (waited >= maxCheckWait || canceled()) return { state: 'skipped', note: 'Contrôles GitHub non terminés après ' + maxCheckWait / 60_000 + ' min.' };
      await new Promise(done => setTimeout(done, poll));
    }
  }

  // Posts the tech lead's review on the pull request and takes it out of draft when approved.
  async function reviewOnPull(task: Task, url: string, patch: Patch, result: ReviewResult, approved: boolean, reviewer: Agent, unverified = false) {
    try {
      const verdict = approved && unverified ? 'Validée sans test, à vérifier avant de fusionner'
        : approved ? 'Validée, prête pour ta revue' : result.verdict === 'ready' ? 'Validée avec suggestions, le développeur les traite' : 'Corrections demandées';
      const suggestions = result.suggestions?.length ? '\n\n**Suggestions**\n\n' + result.suggestions.map(item => '- ' + item).join('\n') : '';
      await postPullReview(url, patch.sha, '**Revue du tech lead · ' + (reviewer.name || 'Tech lead') + ' · ' + verdict + '**\n\n' + result.comment + suggestions +
        (result.consulted?.length ? '\n\n<details><summary>Fichiers transmis au tech lead (' + result.consulted.length + ')</summary>\n\n' + result.consulted.map(item => '- `' + item + '`').join('\n') + '\n\n</details>' : ''),
        '<!-- local-ai-team-review:' + task.id + ':' + patch.sha + ':' + (task.reviewRequests || 0) + ' -->', result.comments || [], patch.diff);
      if (approved && !unverified) {
        await markPullReady(url);
        const current = getState().tasks.find(item => item.id === task.id)!;
        taskUpdate(task.id, { publication: { ...current.publication, draft: false } });
      }
      return {};
    } catch (error) {
      return { error: errorMessage(error).slice(0, 300) };
    }
  }

  function saveHandoff(task: Task, summary: string, result: ReviewResult, held = '') {
    writeFileSync(join(missionDir, task.id + '-' + task.attempt + '.md'), [
      '# ' + task.title, summary, '## Revue', held ? 'Non lancée : ' + held + '.' : task.direct ? 'Aucune : mission directe.' : result.comment,
    ].filter(Boolean).join('\n\n') + '\n', { mode: 0o600 });
  }

  async function sendTask(project: Project, task: Task, input: ActionInput,  { mayWrite, human = false }: { mayWrite?: () => boolean, human?: boolean } = {}) {
    // Read again just before publishing: older missions were never searched. The checks below follow
    // without waiting, so two requests cannot both start the same publication.
    const proposal = belongs(getState().tasks, task?.id, project.id);
    const secretCheck = proposal?.kind === 'code' && proposal.status === 'ready' && !project.sample ? await searchSecrets(proposal.patches || []) : null;
    task = belongs(getState().tasks, task?.id, project.id)!;
    const peer = belongs(getState().tasks, task?.comparison?.peer, project.id);
    if (!task) throw new Error('Mission introuvable.');
    if (task.comparison && (!peer || peer.publication || !human)) throw new Error('La comparaison exige une validation manuelle d’une seule variante.');
    const automatic = Boolean(mayWrite);
    if (project.sample) throw new Error('Utilise un projet avec un dépôt GitHub pour publier une vraie proposition.');
    if (activeTask(task)) throw new Error('Une opération est déjà en cours.');
    const revision = task.kind === 'pull' ? task.pull?.sha : task.candidate;
    if (task.status !== 'ready' || !revision || input.revision !== revision || input.approved !== 'on') throw new Error('Ouvre la dernière revue et confirme la publication.');
    if (task.publication?.state === 'done') throw new Error('La publication est déjà terminée.');
    const text = required(input.text, 'Le texte à publier', 16000);
    const draft = task.publication?.draft ?? !(automatic && task.automatic?.mode === 'merge' && project.autonomy!.mode === 'merge');
    const publication = task.publication || { text, links: {}, draft };
    // A repository without GitHub receives the validated commit directly on its branch, and only by a person.
    const localRepo = (patch: Patch) => !patch.origin && Boolean(belongs(getState().repos, patch.id, project.id)?.path);
    if (task.kind === 'code' && task.patches!.some(patch => !patch.branch || (!patch.origin && !localRepo(patch)))) {
      throw new Error('Chaque dépôt modifié doit avoir un remote origin GitHub et une branche locale active.');
    }
    if (task.kind === 'code' && task.patches!.some(localRepo) && !human) throw new Error('Valide toi-même l’intégration dans un dépôt local.');
    if (task.confidential && !draft) throw new Error('Une correction confidentielle se publie en brouillon.');
    if (publication.text !== text) throw new Error('La reprise doit utiliser le texte déjà validé.');
    if (secretCheck && secretCheck.state !== 'clean') {
      const found = secretCheck.state === 'found';
      // A publication already begun keeps its state, so it can be resumed.
      if (found && !task.publication) taskUpdate(task.id, { status: 'changes', candidate: null, secretCheck,
        tests: [...(task.tests || []).filter(test => test.source !== 'secrets'), ...secretReports(secretCheck, task.patches!)] });
      throw new Error(found ? 'Rien n’a été publié : secret possible dans les lignes ajoutées.\n' + describeSecrets(secretCheck.findings)
        : 'Rien n’a été publié : la recherche de secrets n’a pas abouti. ' + secretCheck.error);
    }
    taskUpdate(task.id, { publication: { ...publication, state: 'sending' }, error: null,
      interventions: (task.interventions || 0) + Number(human && task.kind === 'code') });
    const links = { ...publication.links };
    try {
      if (task.kind === 'pull') {
        links.review = await publishReview(task, text);
      } else {
        for (const patch of task.patches!) {
          if (links[patch.id]) continue;
          if (localRepo(patch)) {
            const outcome = await deliverLocally(belongs(getState().repos, patch.id, project.id)!.path, patch);
            commit(next => {
              const current = belongs(next.tasks, task.id, project.id)!;
              (current.outcomes ||= {})[patch.id] = { ...outcome, date: now(), checkedAt: now() };
            });
            continue;
          }
          if (mayWrite && !mayWrite()) throw new Error('Le workflow ou la configuration des tests a changé.');
          if (task.confidential) await requirePrivateGithubRepo(patch.origin!);
          links[patch.id] = await publishDraft(task, patch, text, { draft, mayWrite, workBranch: workBranchOf(task, patch.id) });
          taskUpdate(task.id, { publication: { ...publication, links: { ...links }, state: 'sending' } });
        }
      }
      if (peer) {
        const other = belongs(getState().tasks, peer.id, project.id)!;
        const running = activeTask(other) && other.status !== 'queued';
        const date = now();
        commit(next => {
          const winner = belongs(next.tasks, task.id, project.id)!;
          const loser = belongs(next.tasks, peer.id, project.id)!;
          winner.publication = { ...publication, links, state: 'done' };
          winner.blockedSince = null;
          (winner.events ||= []).push({ date, label: 'Publié' });
          if (loser.status !== 'canceled') {
            (loser.events ||= []).push({ date, label: 'Annulée' });
            Object.assign(loser, { status: 'canceled', blockedSince: null, candidate: null, waiting: null });
          }
          if (!running) delete loser.comparison!.seed;
          const goal = belongs(next.runs, loser.objectiveId, project.id)?.objective;
          if (goal?.task === loser.id) {
            goal.task = winner.id;
            winner.objectiveId = loser.objectiveId;
            delete loser.objectiveId;
          }
          addJournal(next, project.id, { kind: 'decision', title: 'Comparaison · ' + task.title,
            detail: 'Variante retenue ' + winner.id + ' · ' + winner.developer + ' → ' + winner.reviewer,
            path: 'mission/' + project.id + '/' + winner.id, links: Object.values(links) });
        });
        if (!running) releaseRevisions([...(other.patches || []), other.comparison!.seed].filter(item => item !== undefined));
        drainQueue();
      } else {
        taskUpdate(task.id, { publication: { ...publication, links, state: 'done' } });
      }
      const delivered = task.kind === 'code' && task.patches!.every(localRepo);
      if (!task.confidential) journalEntry(project.id, { kind: 'publication', title: (task.kind === 'pull' ? 'Revue publiée pour ' : delivered ? 'Intégrée en local : ' : 'PR publiée pour ') + '« ' + task.title + ' »' +
        (automatic ? ' par le workflow' : ''), links: Object.values(links) });
      if (task.kind === 'code') releaseRevisions(task.patches);
    } catch (error) {
      taskUpdate(task.id, { publication: { ...publication, links, state: 'failed' }, error: errorMessage(error).slice(0, 900) });
      throw error;
    }
  }

  async function prepareGithubCorrection(task: Task, repo: Repo, access: Parameters<Services['runCorrection']>[2], feedback: Parameters<Services['runCorrection']>[3]) {
    const project = getState().projects.find(item => item.id === task.project)!;
    const developer = belongs(getState().agents, task.developer, task.project);
    const reviewer = belongs(getState().agents, task.reviewer, task.project);
    if (!developer || !reviewer || !scopedRepos(project, developer).some(item => item.id === repo.id) ||
        !scopedRepos(project, reviewer).some(item => item.id === repo.id)) throw new Error('L’équipe ne peut plus accéder au dépôt.');
    await mkdir(intakeDir, { recursive: true, mode: 0o700 });
    const path = await mkdtemp(join(intakeDir, 'repair-'));
    let patches;
    try {
      const base = await access.checkout(path, repo);
      const brief = { ...task, instructions: task.instructions + '\nCorrige le retour GitHub sur la PR existante.',
        memory: recordMemory(task.id, await memoryContext(task.project, task.title, [repo], task.patches![0].files, false, [developer, reviewer], task.id)) };
      const correction = { ...resolveDevelopment({ ...developer, model: task.developerModelUsed }, 1), agenticDevelopment: true };
      const plan = await develop(brief, [base], correction, feedback);
      patches = await prepareRevision(task, plan, revisionsDir);
      const [patch] = patches;
      if (patch.files.some(modifiesCI)) throw new Error('Les modifications de CI exigent une validation manuelle.');
      const secretCheck = await searchSecrets(patches);
      if (secretCheck.state !== 'clean') throw new Error(secretCheck.state === 'found' ? 'Secret possible dans la correction : ' + describeSecrets(secretCheck.findings)
        : 'La recherche de secrets n’a pas abouti. ' + secretCheck.error);
      const dependencies = await searchDependencies(task, patches);
      if (dependencies && dependencies.state !== 'clean') throw new Error(dependencies.state === 'found' ? 'Dépendance à corriger : ' + describeDependencies(dependencies.findings)
        : 'Le contrôle des dépendances n’a pas abouti. ' + dependencies.error);
      const result = await verifyPatch(patch, repo.test, testDir,
        { containerOnly: developer.cli === 'claude' && usesNativeDevelopment(correction, 1) });
      if (result.state !== 'passed') throw new Error('Les tests de la correction échouent : ' + String(result.note || result.output || result.state).slice(0, 300));
      const tests = [{ ...result, repo: patch.name, sha: patch.sha }];
      const verdict = await review({ ...brief, tests, githubFeedback: feedback }, { ...reviewer, model: task.reviewerModelUsed }, patches);
      if (verdict.verdict !== 'ready') throw new Error('La revue interne de la correction demande une intervention.');
      return { patch, tests, review: verdict };
    } catch (error) {
      if (patches) releaseRevisions(patches);
      throw error;
    } finally {
      await rm(path, { recursive: true, force: true });
    }
  }

  // Actions on a PR the team opened first and that is not merged yet.
  function openPullTask(task: Task) {
    if (!task || task.kind !== 'code' || !task.publication?.early || isMerged(task) || task.status === 'canceled' || activeTask(task)) {
      throw new Error('Cette action concerne une PR ouverte par l’équipe, quand aucune étape n’est en cours.');
    }
  }
  // The last review and tests of an open PR. A pass that was restarted or interrupted has cleared them
  // from the mission, but the feedback handed to the developer keeps them.
  function lastReview(task: Task): { review: Task['review'], tests: TestReport[] } {
    if (task.review) return { review: task.review, tests: task.tests || [] };
    const feedback = task.feedback;
    if (!feedback?.verdict) return { review: null, tests: feedback?.tests || [] };
    return { review: { verdict: feedback.verdict, comment: feedback.review, comments: feedback.remarksByLine || [], suggestions: feedback.suggestions || [] },
      tests: feedback.tests || [] };
  }
  // Sends the tech lead's last review back to the developer, who pushes a correction on the PR.
  function addressReview(project: Project, task: Task) {
    openPullTask(task);
    const { review, tests } = lastReview(task);
    if (!review) throw new Error('Aucune revue du tech lead à traiter. Redemande une revue.');
    // Asked by a person, the pass gets a fresh budget of correction passes, e.g. if its tests fail.
    return startTask(project, {}, { ...task, review, tests, manualPull: true, fixRounds: task.autoFix ? 1 : 0, correctionRounds: (task.correctionRounds || 0) + 1,
      interventions: (task.interventions || 0) + 1 });
  }
  function continueCorrections(project: Project, task: Task) {
    if (!task?.correctionPause || task.loop?.state === 'stopped') throw new Error('Cette mission n’est pas en pause.');
    return newCycle(project, task);
  }
  // A person allows a paused or stopped mission one more cycle, with a fresh budget and optional instructions.
  function newCycle(project: Project, task: Task, guidance = '') {
    if ((!task?.loop && !task?.correctionPause) || task.status !== 'changes' || isMerged(task)) throw new Error('Cette mission n’attend pas de nouveau cycle.');
    const instructions = [task.instructions, guidance && 'Consignes complémentaires\n' + guidance].filter(Boolean).join('\n\n');
    const { review, tests } = lastReview(task);
    return startTask(project, {}, { ...task, instructions, review, tests, fixRounds: task.correctionPause && task.autoFix ? 1 : 0, correctionRounds: (task.correctionRounds || 0) + 1,
      manualPull: task.publication?.early ? true : task.manualPull, interventions: (task.interventions || 0) + 1 });
  }
  // Stops the back and forth for good: the proposal, its diff and the tech lead's points are kept.
  function stopLoop(project: Project, task: Task) {
    if (task?.loop?.state !== 'paused') throw new Error('Cette mission n’est pas en pause.');
    commit(next => {
      const current = belongs(next.tasks, task.id, project.id)!;
      current.loop = { ...current.loop, state: 'stopped' };
      (current.events ||= []).push({ date: now(), label: 'Arrêtée, travail conservé' });
      if (current.automatic) current.automatic.detail = 'Mission arrêtée à ta demande. Le travail réalisé est conservé.';
      addJournal(next, project.id, { kind: 'decision', title: 'Arrêt des corrections · ' + current.title, path: 'mission/' + project.id + '/' + task.id });
    });
  }
  // Has the tech lead review the commit currently on the PR again, without a new development pass.
  function requestReview(project: Project, task: Task) {
    openPullTask(task);
    const patch = task.patches?.[0];
    const tests = lastReview(task).tests.filter(test => test.sha === patch?.sha && test.repo === patch?.name);
    if (!patch || patch.sha !== task.publication.sha || !tests.length) {
      throw new Error('Les tests du dernier commit manquent : utilise « Traiter les remarques du TL ».');
    }
    commit(next => {
      const current = belongs(next.tasks, task.id, task.project)!;
      Object.assign(current, { status: 'queued', loop: null, step: null, resumeFrom: null, pendingReview: null, resumeReview: true, tests, retryTests: false, retryDevelopment: false, review: null, error: null, waiting: null, correctionPause: null,
        manualPull: true, suggestionsRound: false, reviewRequests: (current.reviewRequests || 0) + 1, order: nextQueueOrder(next),
        interventions: (current.interventions || 0) + 1, events: [...(current.events || []), { label: 'Revue redemandée', date: now() }] });
      if (current.automatic) Object.assign(current.automatic, { stage: 'started', detail: 'Revue du tech lead redemandée.' });
    });
    drainQueue();
    return task.id;
  }

  // A person wants a second opinion on a direct mission: the tech lead reviews the revision as it stands.
  function reviewDirect(project: Project, task: Task, reviewerId: string) {
    if (!task?.direct || task.status !== 'ready' || task.publication || !task.patches?.length) throw new Error('Cette mission n’attend pas de revue.');
    const reviewer = belongs(getState().agents, reviewerId, project.id);
    if (!reviewer || reviewer.id === task.developer) throw new Error('Choisis un relecteur différent du développeur.');
    if (task.repos.some(id => !scopedRepos(project, reviewer).some(repo => repo.id === id))) throw new Error('Ce relecteur n’a pas accès au dépôt.');
    commit(next => {
      const current = belongs(next.tasks, task.id, task.project)!;
      delete current.direct;
      Object.assign(current, { status: 'queued', reviewer: reviewer.id, reviewerModelUsed: reviewer.model || '', resumeReview: true, retryDevelopment: false,
        step: null, resumeFrom: null, pendingReview: null, error: null, waiting: null, candidate: null, order: nextQueueOrder(next),
        interventions: (current.interventions || 0) + 1, events: [...(current.events || []), { label: 'Revue demandée', date: now() }] });
    });
    drainQueue();
    return task.id;
  }

  // A person accepts the findings shown. They are remembered for their repositories, and the same revision
  // goes on: to its tests if they were held back, otherwise to its review. Agents are not offered this action.
  function allowFindings(project: Project, task: Task, shown: string, { check, list, source, label, title, detail }: { check?: { state: string; date: string; findings: { repo: string; fingerprint: string }[] } | null;
    list: 'allowedSecrets' | 'allowedDependencies'; source: string; label: string; title: string; detail: string }) {
    if (!task || task.status !== 'changes' || check?.state !== 'found' || !task.patches?.length || (task.publication && !task.publication.early) || isMerged(task)) {
      throw new Error('Cette mission n’attend pas cette confirmation.');
    }
    if (shown !== check.date) throw new Error('La proposition a changé. Relis les points signalés.');
    const untested = Boolean(task.dependencyCheck && task.dependencyCheck.state !== 'clean');
    commit(next => {
      const current = belongs(next.tasks, task.id, task.project)!;
      for (const { repo: id, fingerprint } of check.findings) {
        const repo = belongs(next.repos, id, project.id);
        if (repo) repo[list] = [...new Set([...(repo[list] || []), fingerprint])];
      }
      Object.assign(current, { status: 'queued', loop: null, correctionPause: null, step: null, resumeFrom: null, pendingReview: null, resumeReview: !untested, retryTests: untested, retryDevelopment: false,
        ...(current.publication?.early ? { manualPull: true } : {}), tests: (current.tests || []).filter(test => test.source !== source), error: null, waiting: null, candidate: null, order: nextQueueOrder(next),
        interventions: (current.interventions || 0) + 1, events: [...(current.events || []), { label, date: now() }] });
      if (current.automatic) Object.assign(current.automatic, { stage: 'started', detail: label + '.' });
      if (!task.confidential) addJournal(next, project.id, { kind: 'decision', title: title + ' · ' + task.title, detail: detail.slice(0, 400), path: 'mission/' + project.id + '/' + task.id });
    });
    drainQueue();
    return task.id;
  }
  const allowSecrets = (project: Project, task: Task, shown: string) => allowFindings(project, task, shown, { check: task?.secretCheck, list: 'allowedSecrets', source: 'secrets',
    label: 'Valeurs signalées acceptées', title: 'Valeurs signalées comme secrets acceptées', detail: describeSecrets(task?.secretCheck?.findings || []) });
  const allowDependencies = (project: Project, task: Task, shown: string) => allowFindings(project, task, shown, { check: task?.dependencyCheck, list: 'allowedDependencies', source: 'dependencies',
    label: 'Dépendances signalées acceptées', title: 'Dépendances signalées acceptées', detail: describeDependencies(task?.dependencyCheck?.findings || []) });

  return { startTask, reviewDirect, allowSecrets, allowDependencies, compareTask, executeTask, sendTask, prepareGithubCorrection, addressReview, requestReview, continueCorrections, newCycle, stopLoop };
}

export function canCompareTask(task: Task) {
  return Boolean(task?.kind === 'code' && !task.direct && ['ready', 'changes'].includes(task.status) &&
    !task.publication && !task.comparison && task.repos.length === 1 && task.patches?.length === 1 &&
    task.patches[0].id === task.repos[0] && task.patches[0].path && revisionPattern.test(task.patches[0].base));
}

// Sum execution intervals across attempts, excluding time spent in the queue.
function duration(events: { label: string; date: string }[] | undefined, status: string) {
  let total = 0;
  let started = null;
  for (const { label, date } of events || []) {
    if (label === 'Développement' || label === 'Tests') started ??= Date.parse(date);
    if (started !== null && ['Prêt à valider', 'Corrections demandées', 'Tests bloqués', 'Échec', 'En attente du quota', 'Mise en file', 'Annulée'].includes(label)) {
      total += Date.parse(date) - started;
      started = null;
    }
  }
  return total + (started !== null && ['building', 'testing', 'reviewing'].includes(status) ? Date.now() - started : 0);
}

export function comparisonResults(task: Task, state: State) {
  if (!task.comparison) return undefined;
  const variants = state.tasks.filter(item => item.project === task.project && [task.id, task.comparison!.peer].includes(item.id));
  return variants.sort((a, b) => Number(b.id === task.comparison!.original) - Number(a.id === task.comparison!.original)).map(variant => {
    const diff = variant.comparison?.diff || comparisonDiff(variant.patches);
    return { id: variant.id, developer: variant.developer, reviewer: variant.reviewer,
      developerModel: variant.developerModelUsed, reviewerModel: variant.reviewerModelUsed,
      status: variant.status, publication: variant.publication?.state, selected: variant.publication?.state === 'done', verdict: variant.review?.verdict,
      tests: (variant.tests || []).map(({ state, infrastructure }) => ({ state, infrastructure })), diff,
      calls: (state.usage || []).filter(entry => entry.project === variant.project && entry.mission === variant.id)
        .reduce((total, entry) => total + (entry.calls ?? 1), 0),
      durationMs: duration(variant.events, variant.status) };
  });
}

export function comparisonDiff(patches: Patch[] = []) {
  const diff = { files: 0, added: 0, removed: 0 };
  for (const patch of patches) {
    diff.files += patch.files?.length || 0;
    let insideHunk = false;
    for (const line of (patch.diff || '').split('\n')) {
      if (line.startsWith('diff --git ')) insideHunk = false;
      else if (line.startsWith('@@ ')) insideHunk = true;
      else if (insideHunk && line.startsWith('+')) diff.added++;
      else if (insideHunk && line.startsWith('-')) diff.removed++;
    }
  }
  return diff;
}