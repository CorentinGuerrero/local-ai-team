import { AsyncLocalStorage } from 'node:async_hooks';

// One JSON line per event, linked by identifiers. Titles, prompts, code, mails and error messages never enter:
// an error message may quote any of them, so a failure is logged as a category and its detail stays in the mission.
interface LogFields {
  request?: string; action?: string; project?: string; mission?: string; run?: string; objective?: string;
  attempt?: number; step?: string; result?: string; reason?: string; code?: string;
  waitMs?: number; durationMs?: number;
  engine?: string; model?: string; input?: number; cached?: number; output?: number; estimated?: boolean;
  role?: string; pid?: number; signal?: string;
}
const scope = new AsyncLocalStorage<LogFields>();
const identifier = /^[\w.:/+-]{1,120}$/;

/** Runs an action whose events all carry these fields, instead of those of the caller. */
export function withLog<T>(fields: LogFields, action: () => T): T {
  return scope.run(fields, action);
}

export function logEvent(event: string, fields: LogFields = {}) {
  const line: Record<string, unknown> = { time: new Date().toISOString(), event };
  for (const [key, value] of Object.entries({ ...scope.getStore(), ...fields })) {
    if (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'boolean' || (typeof value === 'string' && identifier.test(value))) line[key] = value;
  }
  console.log(JSON.stringify(line));
}

export function failureReason(error: unknown): Pick<LogFields, 'reason' | 'code'> {
  const { quota, daily, noChange, code, message } = Object(error);
  const reason = quota ? 'quota' : daily ? 'daily-limit' : noChange ? 'no-change' : /délai/i.test(String(message)) ? 'timeout' : 'error';
  return { reason, ...(typeof code === 'string' ? { code } : {}) };
}
