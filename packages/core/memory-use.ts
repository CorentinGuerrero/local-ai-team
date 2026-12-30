import { validPath } from '../development/git.js';
import type { MemoryUse } from './types.js';

const USE_LIMIT = 5;
interface Sent { id?: string; text: string }

/** Numbers the lessons a reviewer receives, so its answer names them without copying their text. */
export const numberedLessons = (lessons: string[]) => lessons.map((text, index) => '[L' + (index + 1) + '] ' + text);

/** Keeps what the reviewer said of the lessons it received. A number it was not given is ignored. */
export function cleanMemoryUse(value: unknown, sent: Sent[], date: string): MemoryUse[] {
  const uses = new Map<string, MemoryUse>();
  for (const item of Array.isArray(value) ? value : []) {
    const lesson = sent[Number(/^\[?L?(\d+)\]?$/i.exec(String(item?.lesson ?? '').trim())?.[1]) - 1];
    if (!lesson?.id || uses.has(lesson.id) || !['followed', 'missed'].includes(item.status)) continue;
    const path = typeof item.path === 'string' ? item.path.replace(/^\.\//, '') : '';
    uses.set(lesson.id, { id: lesson.id, text: lesson.text, status: item.status, date,
      ...(validPath(path) ? { path } : {}), note: String(item.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 240) });
    if (uses.size === USE_LIMIT) break;
  }
  return [...uses.values()];
}

/** Adds a review to those before it. An error found through a lesson stays recorded once it is corrected. */
export function mergeMemoryUse(previous: MemoryUse[] = [], next: MemoryUse[] = []) {
  const uses = new Map(previous.map(use => [use.id, use]));
  for (const use of next) {
    const known = uses.get(use.id);
    // The note of the review that found the error says more than the one that confirms the correction.
    uses.set(use.id, use.status === 'followed' && known && (known.status === 'missed' || known.caught) ? { ...known, status: 'followed', caught: true } : use);
  }
  return [...uses.values()];
}
