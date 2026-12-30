import type { Leases } from '../../packages/database/leases.js';
import type { Run, Services, Task } from '../../packages/core/types.js';
import { errorMessage } from '../../packages/core/errors.js';
import { moduleEnabled } from '../../packages/core/project-modules.js';
import { dailyBlock, quotaBlock, withUsage } from '../../packages/core/usage.js';
import { keepAwake } from '../../packages/core/process.js';
import { failureReason, logEvent, withLog } from '../../packages/core/log.js';

type Claim = NonNullable<ReturnType<Leases['claim']>>;
type Job = { ids: string[] } & ({ item: Run; run: true } | { item: Task; run: false });

export function createQueue({ leases, getState, commit, belongs, now, reservations, lazyReviewer,
  awaitedReviewers, wakeReviews, executeRun, executeTask }: Pick<Services, 'getState' | 'commit' | 'belongs' | 'now' | 'lazyReviewer' | 'awaitedReviewers' | 'wakeReviews' | 'executeRun' | 'executeTask'> & { leases: Leases | undefined; reservations: Set<string> }) {
  // When each job was first seen waiting. The first pass runs inside the request that queued the job, which links them.
  const queuedAt = new Map<string, number>();
  const fields = (job: Job) => ({ project: job.item.project, ...(job.run ? { run: job.item.id } : { mission: job.item.id, objective: job.item.objectiveId || undefined }) });

  function drainQueue() {
    const state = getState();
    const ordered: Job[] = [
      ...state.runs.filter(run => run.status === 'queued').reverse().map((run): Job => ({ item: run, ids: [run.agent], run: true })),
      ...state.tasks.filter(task => task.status === 'queued').reverse().map((task): Job => ({
        item: task, ids: task.kind === 'pull' ? [task.reviewer] : task.direct || lazyReviewer(task) ? [task.developer!] : [task.developer!, task.reviewer], run: false,
      })),
    ].sort((a, b) => a.item.order - b.item.order);
    for (const id of queuedAt.keys()) if (!ordered.some(job => job.item.id === id)) queuedAt.delete(id);
    for (const job of ordered) if (!queuedAt.has(job.item.id)) {
      queuedAt.set(job.item.id, Date.now());
      const { waiting } = job.item;
      logEvent('job.queued', { ...fields(job), reason: waiting ? 'daily' in waiting && waiting.daily ? 'daily-limit' : 'quota' : undefined });
    }
    // A tech lead awaited by a review is not taken by a new job in between.
    const blocked = new Set([...reservations, ...awaitedReviewers()]);
    for (const job of ordered) {
      const project = state.projects.find(item => item.id === job.item.project);
      if (!moduleEnabled(project, job.run ? job.item.module ?? 'dev' : 'dev')) continue;
      if (job.run && job.item.scheduleId && !job.item.manualScheduleRun && !job.item.waiting && !belongs(state.schedules, job.item.scheduleId, job.item.project)?.active) continue;
      // An engine at its subscription quota keeps its jobs queued; tick() retries after the reset.
      if (job.ids.some(id => quotaBlock(state, belongs(state.agents, id, job.item.project)?.cli!))) continue;
      // A project at its daily limit waits for the next day, or for a higher limit.
      if (job.item.waiting?.daily && dailyBlock(state, job.item.project)) continue;
      const available = job.ids.every(id => !blocked.has(id));
      for (const id of job.ids) blocked.add(id);
      if (!available) continue;
      const claim = leases?.claim(job.run ? 'runs' : 'tasks', job.item.id);
      if (leases && !claim) continue;
      for (const id of job.ids) reservations.add(id);
      const waitMs = Date.now() - queuedAt.get(job.item.id)!;
      queuedAt.delete(job.item.id);
      // Other jobs may start in the same pass: each has its own fields, not those of the current request.
      void withLog({ ...fields(job), attempt: claim?.attempt }, () => settle(job, claim, waitMs));
    }

    async function settle(job: Job, claim: Claim | undefined, waitMs: number) {
      let failed = false;
      const started = Date.now();
      logEvent('job.start', { waitMs });
      try {
        const execute = () => keepAwake(() => withUsage({ getState, commit, project: job.item.project, id: job.item.id, now },
          () => job.run ? executeRun(job.item) : executeTask(job.item)));
        await (claim ? leases!.run(claim, execute) : execute());
        const state = getState();
        const saved = (job.run ? state.runs : state.tasks).find(item => item.id === job.item.id);
        logEvent('job.end', { result: saved?.status === 'queued' ? 'waiting' : saved?.status || 'removed', durationMs: Date.now() - started });
      } catch (error) {
        failed = true;
        logEvent('job.end', { result: 'failed', durationMs: Date.now() - started, ...failureReason(error) });
        console.error('Local AI Team · ' + (job.run ? 'analyse ' : 'mission ') + job.item.id + ' : ' + errorMessage(error));
      } finally {
        // A canceled mission still owns its agents until its running work and cleanup finish.
        if (claim) leases!.release(claim);
        for (const id of job.ids) reservations.delete(id);
        wakeReviews();
        // A job that failed before leaving the queue (an unwritable database, for instance) would be picked
        // again at once and loop; the queue waits a few seconds before trying again.
        if (failed) setTimeout(drainQueue, 5000).unref?.();
        else drainQueue();
      }
    }
  }

  return leases ? () => leases.outside(drainQueue) : drainQueue;
}
