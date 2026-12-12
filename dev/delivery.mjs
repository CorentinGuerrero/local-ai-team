export const isMerged = task => task?.patches?.length && task.patches.every(patch => task.outcomes?.[patch.id]?.state === 'merged');
export const hasClosedPull = task => Object.values(task?.outcomes || {}).some(outcome => outcome.state === 'closed');
export const modifiesCI = path => /^(?:\.github\/|\.circleci\/|\.gitlab-ci\.yml$|Jenkinsfile$|azure-pipelines\.ya?ml$)/i.test(path);

export function sameAutomation(current, expected) {
  return current?.status === 'ready' && !current.replacedAt &&
    current.candidate === expected.candidate && current.attempt === expected.attempt &&
    current.automatic?.policy === expected.automatic?.policy && current.automatic?.stage === expected.automatic?.stage;
}

export function transitionAutomation(current, expected, changes, now) {
  if (!current?.automatic || !sameAutomation(current, expected) || current.automatic.stage === 'merged' ||
      (isMerged(current) && changes.stage !== 'merged')) return false;
  Object.assign(current.automatic, changes);
  current.blockedSince = deliveryBlocked(current) ? current.blockedSince || now() : null;
  return true;
}

export function deliveryBlocked(task) {
  if (task.status === 'canceled' || isMerged(task) || task.automatic?.stage === 'merged' || task.replacedAt) return false;
  if (hasClosedPull(task) || ['blocked', 'error'].includes(task.automatic?.stage) || task.publication?.state === 'failed') return true;
  if (['done', 'sending'].includes(task.publication?.state)) return false;
  return ['failed', 'changes'].includes(task.status) ||
    (task.status === 'ready' && (!task.automatic || task.error));
}

export function deliveryMetrics(tasks, currentTime = Date.now()) {
  tasks = tasks.filter(task => task.kind === 'code');
  const recent = tasks.filter(task => Date.parse(task.requestedAt || task.date) >= currentTime - 30 * 86_400_000);
  const delivered = recent.filter(task => task.requestedAt && isMerged(task));
  const blocked = tasks.filter(deliveryBlocked);
  const oldestBlockedAt = blocked.map(task => task.blockedSince || task.date).sort()[0];
  const counts = { launched: recent.length, merged: recent.filter(task => isMerged(task) || task.automatic?.stage === 'merged').length,
    blocked: recent.filter(deliveryBlocked).length,
    canceled: recent.filter(task => task.status === 'canceled' && !isMerged(task) && task.automatic?.stage !== 'merged').length,
    replaced: recent.filter(task => task.replacedAt && task.status !== 'canceled' && !isMerged(task) && task.automatic?.stage !== 'merged').length, oldestBlockedAt };
  counts.inProgress = counts.launched - counts.merged - counts.blocked - counts.replaced - counts.canceled;
  const total = delivered.length;
  if (!total) return { total, ...counts };
  const delays = delivered.map(task => Math.max(0, Math.max(...Object.values(task.outcomes).map(result => Date.parse(result.date))) -
    Date.parse(task.requestedAt || task.date))).sort((a, b) => a - b);
  const median = (delays[Math.floor((total - 1) / 2)] + delays[Math.floor(total / 2)]) / 2;
  const averageInterventions = delivered.reduce((sum, task) => sum + (task.interventions || 0), 0) / total;
  const unchanged = delivered.filter(task => task.review?.verdict === 'ready' && !task.manualRetries &&
    task.patches.every(patch => task.outcomes[patch.id].head === patch.sha)).length;
  return { total, median, averageInterventions, unchanged, ...counts };
}

export function taskSummary(task) {
  const { patches, pull, tests, feedback, githubRepair, developmentProgress, memoryUsed, ...summary } = task;
  const { diffs, tests: previousTests, ...feedbackSummary } = feedback || {};
  const patchSummary = ({ diff, ...patch }) => patch;
  const testSummary = ({ output, ...test }) => test;
  return {
    ...summary,
    patches: patches?.map(patchSummary),
    pull: pull && patchSummary(pull),
    tests: tests?.map(testSummary),
    feedback: feedback && { ...feedbackSummary, tests: previousTests?.map(testSummary) },
  };
}
