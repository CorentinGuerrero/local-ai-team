import type { State, Agent, Task, UsageEntry, Engine } from './types.js';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { logEvent } from './log.js';

type UsageContext = Pick<import('./types.js').CoreServices, 'getState' | 'commit' | 'now'> & { project: string, id: string };
const scope = new AsyncLocalStorage<UsageContext>();
// Days follow the machine's clock, like the subscription limits people see in their CLI.
export const localDay = (date: Date | number | string = new Date()) => new Date(date).toLocaleDateString('sv');
const day = () => localDay();

export function withUsage<T>(context: UsageContext, action: () => T): T {
  return scope.run(context, action);
}

// The project's own daily share is reached: its work waits for the next local day. This is not a
// provider quota, so the error carries no `quota` field and never pauses an engine.
export class DailyLimitError extends Error {
  daily: { daily: true, until: string, detail: string };
  constructor(calls: number, clock = new Date()) {
    const detail = 'Part du quota réservée à ce projet atteinte pour aujourd’hui (' + calls + ' appels). Les missions reprendront demain.';
    super(detail);
    const until = new Date(clock.getFullYear(), clock.getMonth(), clock.getDate() + 1).toISOString();
    this.daily = { daily: true, until, detail };
  }
}

// Whether the project has used its daily calls. Ollama calls consume no subscription quota.
export function dailyBlock(state: State, projectId: string, clock = Date.now()) {
  const dailyCalls = state.projects.find(item => item.id === projectId)?.budget?.dailyCalls;
  if (!dailyCalls) return false;
  const today = localDay(clock);
  return (state.usage || []).filter(entry => entry.project === projectId && entry.engine !== 'ollama' && localDay(entry.date) === today).length >= dailyCalls;
}

export function startUsage(agent: Pick<Agent, 'cli'> & Partial<Agent>, prompt: string) {
  const context = scope.getStore();
  if (!context) return () => {};
  const { getState, commit, project, id, now } = context;
  const blocked = quotaBlock(getState(), agent.cli);
  if (blocked) throw new QuotaError(agent.cli, blocked.detail, blocked.until);
  // The only limit reserves part of the shared subscription quota for other uses of the CLIs.
  if (agent.cli !== 'ollama' && dailyBlock(getState(), project)) {
    const limit = getState().projects.find(item => item.id === project)?.budget?.dailyCalls;
    if (limit) throw new DailyLimitError(limit);
  }
  const input = Math.ceil(Buffer.byteLength(prompt) / 4);
  // The cost Claude Code reports is kept for information only: with a subscription it is the API
  // equivalent, not a spend. Limits apply to calls, and provider quotas pause the engine (quotaFailure).
  const entry = { id: randomUUID(), project, date: now(), mission: id, agent: agent.id ?? '', engine: agent.cli, model: agent.model || 'par défaut',
    estimated: true, input, output: 0, usd: null, pending: true };
  commit(next => { (next.usage ||= []).push(entry); });
  const started = Date.now();
  return (text?: string, usage?: Partial<UsageEntry>) => commit(next => {
    const saved = next.usage?.find(item => item.id === entry.id);
    logEvent('agent.call', { project, engine: agent.cli, model: agent.model || undefined, result: text ? 'ok' : 'failed', durationMs: Date.now() - started,
      input: usage?.input ?? input, cached: usage?.cached, output: usage?.output, estimated: usage?.input === undefined });
    if (!saved) return;
    saved.pending = false;
    saved.output = Math.ceil(Buffer.byteLength(text || '') / 4);
    if (usage?.input !== undefined && usage.output !== undefined && Number.isSafeInteger(usage.input) && usage.input >= 0 && Number.isSafeInteger(usage.output) && usage.output >= 0) {
      Object.assign(saved, { estimated: false, input: usage.input, output: usage.output });
      // Part of the input read from the provider's cache, which weighs much less than new tokens.
      if (usage.cached !== undefined && Number.isSafeInteger(usage.cached)) saved.cached = Math.min(usage.cached, usage.input);
    }
    if (usage?.usd != null && Number.isFinite(usage.usd) && usage.usd >= 0) Object.assign(saved, { usd: usage.usd, reportedCost: true });
  });
}

// How each agent and model delivers: missions handled and merged at the first attempt.
// Tokens and API-equivalent costs stay recorded in usage but are not shown: with a CLI
// subscription they are not what people pay.
export function usageSummary(entries: UsageEntry[], tasks: Task[]) {
  const groups = new Map<string, Pick<UsageEntry, 'agent' | 'engine' | 'model'> & { calls: number; missions: Set<string> }>();
  const missions = new Map<string, Task>();
  for (const task of tasks) missions.set(task.id, task);
  for (const entry of entries) {
    const key = JSON.stringify([entry.agent, entry.engine, entry.model]);
    const group = groups.get(key) || { agent: entry.agent, engine: entry.engine, model: entry.model, calls: 0, missions: new Set<string>() };
    // A daily aggregate stands for several calls.
    group.calls += entry.calls ?? 1;
    group.missions.add(entry.mission);
    groups.set(key, group);
  }
  return { today: entries.filter(entry => entry.engine !== 'ollama' && localDay(entry.date) === day()).length,
    models: [...groups.values()].map(({ missions: ids, ...group }) => ({
      ...group, missions: ids.size,
      mergedWithoutRetry: [...ids].filter(id => {
        const task = missions.get(id);
        return task?.attempt === 1 && !task.githubRepair?.attempted && (task.automatic?.stage === 'merged' ||
          (task.patches?.length && task.patches.every(patch => task.outcomes?.[patch.id]?.state === 'merged')));
      }).length,
    })) };
}

// Subscription quotas (Claude, ChatGPT, Copilot) surface as CLI errors. They pause the engine
// instead of failing the mission, and the queue resumes once the announced reset time passes.
const quotaPattern = /usage limit|rate[ _-]?limit|hit your [\w -]{0,30}limit|limit reached|quota|too many requests|\b429\b|premium requests?|out of (?:usage )?(?:credits|requests)/i;
const clearQuotaPattern = /usage limit reached|hit your [\w -]{0,30}limit|limit reached[^\n]*resets?|out of usage credits/i;
const minute = 60_000;

export class QuotaError extends Error {
  quota: { engine: string, until: string, detail: string };
  constructor(engine: Engine, detail: string, until: string) {
    super('Quota ' + engine + ' atteint · reprise prévue le ' + until + '. ' + detail);
    this.quota = { engine, until, detail };
  }
}

// Reset time in the announced time zone (Claude Code adds one), else in the machine's zone,
// which is the one Codex uses. Without a date, the next occurrence of that time.
function zonedTime(clock: Date, { hours, minutes, month, day, year }: { hours: number, minutes: number, month?: number, day?: number, year?: number }, zone?: string) {
  let format: Intl.DateTimeFormat | null = null;
  try {
    if (zone) format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  } catch {}
  const wall = (time: number | Date) => {
    if (!format) {
      const date = new Date(time);
      return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds());
    }
    const parts = Object.fromEntries(format.formatToParts(time).map(part => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  };
  const instant = (target: number) => {
    const guess = target - (wall(target) - target);
    return guess + target - wall(guess);
  };
  const today = new Date(wall(clock));
  if (month !== undefined) {
    const announced = instant(Date.UTC(year ?? today.getUTCFullYear(), month, day, hours, minutes));
    return year === undefined && announced < clock.getTime() - 86_400_000
      ? instant(Date.UTC(today.getUTCFullYear() + 1, month, day, hours, minutes)) : announced;
  }
  for (let offset = 0; offset < 3; offset++) {
    const next = instant(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset, hours, minutes));
    if (next > clock.getTime()) return next;
  }
  return null;
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const resetPattern = /(?:resets?|try again|réessaie|reprise)\s+(?:(?:at|on|à)\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b,?\s*(?:(\d{4})\b,?\s*)?(?:at\s+)?)?(?:(\d{1,2})(?:[:h](\d{2}))?\s*(am|pm)?)?/i;

export function quotaResume(text: string, clock = new Date()) {
  const epoch = /\|(\d{10})\b/.exec(text);
  let resume = epoch ? Number(epoch[1]) * 1000 : null;
  const duration = !resume && /(?:in|dans)\s+((?:\d+\s*(?:days?|jours?|d|hours?|heures?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,]*(?:and|et)?\s*)+)/i.exec(text);
  if (duration) {
    const units: Record<string, number> = { d: 1440, j: 1440, h: 60, m: 1, s: 1 / 60 };
    resume = clock.getTime() + [...duration[1].matchAll(/(\d+)\s*([a-z])/gi)]
      .reduce((total, [, amount, unit]) => total + Number(amount) * (units[unit.toLowerCase()] ?? 0) * minute, 0);
  }
  const at = !resume && resetPattern.exec(text);
  if (at && (at[1] || at[4])) {
    let hours = at[4] ? Number(at[4]) % (at[6] ? 12 : 24) : 0;
    if (at[6]?.toLowerCase() === 'pm') hours += 12;
    const zone = /\(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+|UTC)\)/.exec(text.slice(at.index))?.[1];
    resume = zonedTime(clock, { hours, minutes: Number(at[5] || 0), ...(at[1] ? {
      month: months.indexOf(at[1].toLowerCase()), day: Number(at[2]), year: at[3] ? Number(at[3]) : undefined } : {}) }, zone);
  }
  const delay = resume ? resume - clock.getTime() + minute : 30 * minute;
  return new Date(clock.getTime() + Math.min(Math.max(delay, minute), 7 * 1440 * minute)).toISOString();
}

export function quotaFailure(engine: Engine, text: string, { exitedCleanly = false, clock }: { exitedCleanly?: boolean, clock?: Date } = {}) {
  if (engine === 'ollama' || !(exitedCleanly ? clearQuotaPattern : quotaPattern).test(text)) return null;
  const detail = String(text).trim().split('\n').filter(line => quotaPattern.test(line)).at(-1)?.slice(0, 240) || 'Limite d’usage du fournisseur.';
  const error = new QuotaError(engine, detail, quotaResume(text, clock));
  const context = scope.getStore();
  context?.commit(next => {
    const previous = next.engineQuota?.[engine];
    if (previous && previous.until >= error.quota.until) return;
    // A limit reached while the engine was not already paused counts in the weekly history.
    if (!previous || Date.parse(previous.until) <= Date.parse(context.now())) {
      next.quotaHistory = [{ engine, date: context.now(), until: error.quota.until }, ...(next.quotaHistory || [])].slice(0, 100);
    }
    next.engineQuota = { ...next.engineQuota, [engine]: { until: error.quota.until, detail, date: context.now() } };
  });
  return error;
}

// State of each subscription the project's agents use. Calls count across all projects, since
// they share the same subscription; projectToday is this project's share.
export function engineStatus(state: State, projectId: string, clock = Date.now()) {
  const used = new Set([...state.agents.filter(agent => agent.project === projectId).map(agent => agent.cli),
    ...(state.usage || []).filter(entry => entry.project === projectId).map(entry => entry.engine)]);
  const today = localDay(clock);
  const week = clock - 7 * 86_400_000;
  const engines: Engine[] = ['claude', 'codex', 'copilot', 'ollama'];
  return engines.filter(engine => used.has(engine)).map(engine => {
    const calls = (state.usage || []).filter(entry => entry.engine === engine && localDay(entry.date) === today);
    const limits = (state.quotaHistory || []).filter(item => item.engine === engine && Date.parse(item.date) >= week);
    const paused = quotaBlock(state, engine, clock);
    // A daily aggregate stands for several calls.
    const total = (entries: UsageEntry[]) => entries.reduce((sum, entry) => sum + (entry.calls ?? 1), 0);
    return { engine, today: total(calls), projectToday: total(calls.filter(entry => entry.project === projectId)),
      paused: paused ? { until: paused.until, detail: paused.detail } : null, limitsThisWeek: limits.length, lastLimit: limits[0]?.date || null };
  });
}

export function quotaBlock(state: State, engine: Engine, clock = Date.now()) {
  const blocked = state.engineQuota?.[engine];
  return blocked && Date.parse(blocked.until) > clock ? blocked : null;
}

export function dailyCallLimit(value: unknown, previous?: number | null) {
  if (value === undefined) return previous ?? null;
  if (value === '') return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 10_000) throw new Error('Indique un budget entre 1 et 10 000 appels ou laisse le champ vide.');
  return number;
}
