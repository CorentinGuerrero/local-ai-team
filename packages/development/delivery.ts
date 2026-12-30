import type { Task, Run, TestResult, Patch } from '../core/types.js';

export const isMerged = (task?: Task) => task?.patches?.length && task.patches.every(patch => task.outcomes?.[patch.id]?.state === 'merged');
export const hasClosedPull = (task?: Task) => Object.values<{ state: string }>(task?.outcomes || {}).some(outcome => outcome.state === 'closed');
export const modifiesCI = (path: string) => /^(?:\.github\/|\.circleci\/|\.gitlab-ci\.yml$|Jenkinsfile$|azure-pipelines\.ya?ml$)/i.test(path);

export function sameAutomation(current: Task | undefined, expected: Task) {
  return current?.status === 'ready' && !current.replacedAt &&
    current.candidate === expected.candidate && current.attempt === expected.attempt &&
    current.automatic?.policy === expected.automatic?.policy && current.automatic?.stage === expected.automatic?.stage;
}

export function transitionAutomation(current: Task | undefined, expected: Task, changes: Record<string, unknown>, now: () => string) {
  if (!current?.automatic || !sameAutomation(current, expected) || current.automatic.stage === 'merged' ||
      (isMerged(current) && changes.stage !== 'merged')) return false;
  Object.assign(current.automatic, changes);
  current.blockedSince = deliveryBlocked(current) ? current.blockedSince || now() : null;
  return true;
}

export function deliveryBlocked(task: Task) {
  if (task.status === 'canceled' || isMerged(task) || task.automatic?.stage === 'merged' || task.replacedAt) return false;
  if (hasClosedPull(task) || ['blocked', 'error'].includes(task.automatic?.stage) || task.publication?.state === 'failed') return true;
  if (['done', 'sending'].includes(task.publication?.state)) return false;
  return ['failed', 'changes'].includes(task.status) ||
    (task.status === 'ready' && (!task.automatic || task.error));
}

export function deliveryMetrics(tasks: Task[], currentTime = Date.now()) {
  tasks = tasks.filter(task => task.kind === 'code');
  const recent = tasks.filter(task => Date.parse(task.requestedAt || task.date) >= currentTime - 30 * 86_400_000);
  const delivered = recent.filter(task => task.requestedAt && isMerged(task));
  const blocked = tasks.filter(deliveryBlocked);
  const oldestBlockedAt = blocked.map(task => task.blockedSince || task.date).sort()[0];
  const counts = { inProgress: 0, launched: recent.length, merged: recent.filter(task => isMerged(task) || task.automatic?.stage === 'merged').length,
    blocked: recent.filter(deliveryBlocked).length,
    canceled: recent.filter(task => task.status === 'canceled' && !isMerged(task) && task.automatic?.stage !== 'merged').length,
    replaced: recent.filter(task => task.replacedAt && task.status !== 'canceled' && !isMerged(task) && task.automatic?.stage !== 'merged').length, oldestBlockedAt };
  counts.inProgress = counts.launched - counts.merged - counts.blocked - counts.replaced - counts.canceled;
  const total = delivered.length;
  if (!total) return { total, ...counts };
  const delays = delivered.map(task => Math.max(0, Math.max(...Object.values<{ date: string }>(task.outcomes).map(result => Date.parse(result.date))) -
    Date.parse(task.requestedAt || task.date))).sort((a, b) => a - b);
  const median = (delays[Math.floor((total - 1) / 2)] + delays[Math.floor(total / 2)]) / 2;
  const averageInterventions = delivered.reduce((sum, task) => sum + (task.interventions || 0), 0) / total;
  const unchanged = delivered.filter(task => task.review?.verdict === 'ready' && !task.manualRetries &&
    task.patches?.every(patch => task.outcomes[patch.id].head === patch.sha)).length;
  return { total, median, averageInterventions, unchanged, ...counts };
}

const WEEK = 7 * 86_400_000;
const lastMergeTime = (task: Task) => Math.max(...Object.values<{ date: string }>(task.outcomes || {}).map(result => Date.parse(result.date)));
const inWindow = (time: number, from: number, to: number) => Number.isFinite(time) && time >= from && time < to;

// Weekly review of one project: the last 7 days against the 7 days before. Only counts and
// links to the original item are returned (no output, plan or confidential title), and no
// financial gain or time saved is ever estimated. `enough` is false when nothing happened.
export function weeklyReview(tasks: Task[], runs: Run[], projectId: string, currentTime = Date.now()) {
  // Confidential items are excluded before any count or link, so neither title nor id leaks.
  const own = tasks.filter(task => task.project === projectId && task.kind === 'code' && !task.confidential);
  const goals = runs.filter(run => run.project === projectId && run.objective && !run.confidential);
  const title = (item: Task | Run) => item.title || item.id;
  const week = (from: number, to: number) => {
    const launched = own.filter(task => inWindow(Date.parse(task.requestedAt || task.date), from, to));
    const merged = own.filter(task => isMerged(task) && inWindow(lastMergeTime(task), from, to));
    const verified = goals.filter(run => run.objective.completedAt && run.objective.verification &&
      inWindow(Date.parse(run.objective.completedAt), from, to));
    const link = (type: string, item: Task | Run) => ({ type, id: item.id, title: title(item) });
    return { launched: launched.length, merged: merged.length, verified: verified.length,
      items: { launched: launched.map(task => link('mission', task)), merged: merged.map(task => link('mission', task)),
        verified: verified.map(run => link('objective', run)) } };
  };
  const current = week(currentTime - WEEK, currentTime + 1);
  const previous = week(currentTime - 2 * WEEK, currentTime - WEEK);
  const needsAttention = own.filter(deliveryBlocked).map(task => ({ type: 'mission', id: task.id, title: title(task) }));
  const enough = current.launched + current.merged + current.verified + previous.launched + previous.merged + previous.verified > 0;
  const delta = (key: 'launched' | 'merged' | 'verified') => current[key] - previous[key];
  return { project: projectId, enough, current, previous,
    change: { launched: delta('launched'), merged: delta('merged'), verified: delta('verified') }, needsAttention };
}

export function taskSummary(task: Task) {
  const { patches, pull, tests, feedback, githubRepair, developmentProgress, memoryUsed, memoryUse, fileRemarks, ...summary } = task;
  const { diffs, tests: previousTests, ...feedbackSummary } = feedback || {};
  const patchSummary = ({ diff, ...patch }: Patch) => patch;
  const testSummary = ({ output, ...test }: TestResult) => test;
  return {
    ...summary,
    patches: patches?.map(patchSummary),
    pull: pull && patchSummary(pull),
    tests: tests?.map(testSummary),
    feedback: feedback && { ...feedbackSummary, tests: previousTests?.map(testSummary) },
  };
}
