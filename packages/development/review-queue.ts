import type { Task } from '../core/types.js';

// Reservation of the tech lead in the workflow. A workflow mission reserves its developer from the start
// and its tech lead only for the review, so one tech lead serves several developers. Missions waiting for
// a review take the tech lead in queue order, and a new job does not take it in between.

export function createReviewQueue(reservations: Set<string>, drainQueue: () => void) {
  const lazyReviewer = (task: Task) => task.kind === 'code' && Boolean(task.automatic);
  const waits: { agent: string; task: string; order: number }[] = [];
  const wakeups = new Set<() => void>();
  function wakeReviews() {
    for (const wake of wakeups) wake();
    wakeups.clear();
  }
  /** Waits until the tech lead of the mission is free and reserves it. Returns false if the mission is canceled meanwhile. */
  async function reserveReviewer(task: Task, canceled: () => boolean, onWait?: () => void) {
    if (!lazyReviewer(task)) return true;
    const wait = { agent: task.reviewer, task: task.id, order: task.order ?? 0 };
    let announced = false;
    try {
      for (;;) {
        if (canceled()) return false;
        const first = waits.filter(item => item.agent === wait.agent).sort((a, b) => a.order - b.order)[0];
        if (!reservations.has(wait.agent) && (!first || first === wait)) {
          reservations.add(wait.agent);
          return true;
        }
        if (!waits.includes(wait)) waits.push(wait);
        if (!announced) {
          announced = true;
          onWait?.();
        }
        // Woken when an agent is released; the timer also notices a cancellation.
        await new Promise<void>(resolve => {
          wakeups.add(resolve);
          setTimeout(resolve, 2000).unref?.();
        });
      }
    } finally {
      if (waits.includes(wait)) waits.splice(waits.indexOf(wait), 1);
    }
  }
  function releaseReviewer(task: Task) {
    if (!lazyReviewer(task)) return;
    reservations.delete(task.reviewer);
    wakeReviews();
    drainQueue();
  }
  return { lazyReviewer, reserveReviewer, releaseReviewer, wakeReviews, awaitedReviewers: () => waits.map(wait => wait.agent) };
}
