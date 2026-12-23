import type { Project, Run, State, Task } from '../../../packages/core/types.js';

// A visit ends after this long without any activity: a reload in between keeps the same recap.
const VISIT_GAP = 30 * 60_000;
const visitKey = 'lat-visit';
interface Visit { since: number | null; seen: number }

// `since` is when the person was last here before this visit; null on the very first one.
export function nextVisit(known: Visit | null, now: number): Visit {
  if (!known) return { since: null, seen: now };
  return { since: now - known.seen > VISIT_GAP ? known.seen : known.since, seen: now };
}

function savedVisit(storage: Storage): Visit | null {
  try {
    const { since, seen } = JSON.parse(storage.getItem(visitKey)!);
    return Number.isFinite(seen) ? { since: Number.isFinite(since) ? since : null, seen } : null;
  } catch { return null; }
}

export function recordVisit(storage: Storage, now = Date.now()) {
  const visit = nextVisit(savedVisit(storage), now);
  // A full or blocked storage only costs the recap its memory.
  try { storage.setItem(visitKey, JSON.stringify(visit)); } catch { /* Kept for this page only. */ }
  return visit.since;
}

export type RecapKind = 'delivered' | 'ready' | 'blocked';
export interface RecapEntry { type: 'mission' | 'objectif'; id: string; project: Project; title: string; label: string; kind: RecapKind; date: number }

const latest = (dates: (string | undefined)[]) => Math.max(0, ...dates.map(date => Date.parse(date!)).filter(Number.isFinite));

// What finished or stopped since then, once per item and in its current state, most recent first.
export function recapEntries(state: State, since: number, stateOf: (task: Task) => string[], blockedLabels: string[]) {
  const projects = new Map(state.projects.filter(project => !project.sample && project.type !== 'assistant' &&
    (project.modules ?? ['dev']).includes('dev')).map(project => [project.id, project]));
  const entries = new Map<string, RecapEntry>();
  for (const task of state.tasks) {
    const project = projects.get(task.project);
    if (!project || task.confidential) continue;
    const date = latest([task.events?.at(-1)?.date, ...Object.values<{ date?: string }>(task.outcomes || {}).map(outcome => outcome.date)]);
    const [lane, label] = stateOf(task);
    if (date <= since || !['decision', 'delivered'].includes(lane)) continue;
    const kind = lane === 'delivered' ? 'delivered' : task.status === 'ready' && !blockedLabels.includes(label) ? 'ready' : 'blocked';
    entries.set('mission:' + task.id, { type: 'mission', id: task.id, project, title: task.title, label, kind, date });
  }
  for (const run of state.runs as Run[]) {
    const project = projects.get(run.project);
    const date = latest([run.objective?.completedAt]);
    if (!project || run.confidential || date <= since) continue;
    // The objective stands for the mission that reached it.
    entries.delete('mission:' + run.objective.task);
    entries.set('objectif:' + run.id, { type: 'objectif', id: run.id, project, title: run.title, label: 'Critère atteint', kind: 'delivered', date });
  }
  return [...entries.values()].sort((a, b) => b.date - a.date);
}
