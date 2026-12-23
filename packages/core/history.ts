import type { State, UsageEntry, JournalEntry } from './types.js';

// Moves old entries out of the live state: usage of past days is summed per day, mission, agent and
// model, and older journal entries are archived. Storage writes them in the same transaction.

export const keptJournalEntries = 200;

/** Returns the state without the old entries, and those entries for storage to archive. */
export function splitHistory(state: State, clock = new Date()) {
  const midnight = new Date(clock.getFullYear(), clock.getMonth(), clock.getDate()).getTime();
  const usage: UsageEntry[] = [];
  const journal: JournalEntry[] = [];
  // Today's detail stays live for the daily limit; a call in progress stays until it settles.
  const liveUsage = (state.usage || []).filter(entry => {
    if (entry.pending || !(Date.parse(entry.date) < midnight)) return true;
    usage.push(entry);
    return false;
  });
  const counts = new Map<string, number>();
  // The journal is ordered from the most recent entry.
  const liveJournal = (state.journal || []).filter(entry => {
    const count = (counts.get(entry.project) || 0) + 1;
    counts.set(entry.project, count);
    if (count <= keptJournalEntries) return true;
    journal.push(entry);
    return false;
  });
  if (!usage.length && !journal.length) return { state, archive: { usage, journal } };
  return { state: { ...state, ...(usage.length ? { usage: liveUsage } : {}), ...(journal.length ? { journal: liveJournal } : {}) },
    archive: { usage, journal } };
}
