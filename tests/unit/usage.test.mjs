import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engineStatus, localDay, quotaFailure, startUsage, usageSummary, withUsage } from '../../dist/packages/core/usage.js';

test('the daily share of the quota counts paid engines only and the summary reports delivery, not costs', () => {
  let state = { projects: [{ id: 'a', budget: { dailyCalls: 2 } }], agents: [], usage: [] };
  const context = { getState: () => state, commit(update) { const next = structuredClone(state); update(next); state = next; },
    project: 'a', id: 'first', now: () => new Date().toISOString() };
  const agent = { id: 'agent', cli: 'claude', model: 'model' };
  withUsage(context, () => {
    startUsage(agent, 'brief')('réponse', { input: 10, output: 20, usd: 0.00005 });
    startUsage({ id: 'local', cli: 'ollama', model: 'qwen' }, 'brief')('réponse');
  });
  withUsage({ ...context, id: 'second' }, () => startUsage(agent, 'brief')('résultat'));
  assert.throws(() => withUsage({ ...context, id: 'third' }, () => startUsage(agent, 'brief')), /Part du quota réservée à ce projet atteinte/);
  withUsage({ ...context, id: 'third' }, () => startUsage({ id: 'local', cli: 'ollama', model: 'qwen' }, 'brief')('ok'));
  const summary = usageSummary(state.usage, [{ id: 'first', attempt: 1, automatic: { stage: 'merged' } }]);
  assert.equal(summary.today, 2, 'Ollama ne consomme pas de quota');
  const claude = summary.models.find(model => model.engine === 'claude');
  assert.deepEqual([claude.missions, claude.mergedWithoutRetry, claude.usd, claude.tokens], [2, 1, undefined, undefined]);
  assert.equal(state.usage[0].usd, 0.00005, 'le coût mesuré reste enregistré');
});

test('engine status shares calls across projects and counts limits reached this week', () => {
  const clock = Date.parse('2026-11-28T15:00:00Z');
  let state = { agents: [{ id: 'dev', project: 'a', cli: 'claude' }, { id: 'pm', project: 'a', cli: 'ollama' }],
    usage: [
      { project: 'a', engine: 'claude', date: new Date(clock - 3_600_000).toISOString() },
      { project: 'b', engine: 'claude', date: new Date(clock - 7_200_000).toISOString() },
      { project: 'a', engine: 'claude', date: new Date(clock - 3 * 86_400_000).toISOString() },
    ], quotaHistory: [{ engine: 'claude', date: new Date(clock - 10 * 86_400_000).toISOString(), until: '' }] };
  const context = { getState: () => state, commit(update) { const next = structuredClone(state); update(next); state = next; },
    now: () => new Date(clock).toISOString() };
  withUsage(context, () => quotaFailure('claude', "You've hit your usage limit · resets 6pm", { exitedCleanly: true, clock: new Date(clock) }));
  withUsage(context, () => quotaFailure('claude', "You've hit your usage limit · resets 7pm", { exitedCleanly: true, clock: new Date(clock) }));
  assert.equal(state.quotaHistory.length, 2, 'une pause prolongée ne compte qu’une fois');
  const [claude, ollama] = engineStatus(state, 'a', clock);
  assert.equal(localDay(clock), new Date(clock).toLocaleDateString('sv'));
  assert.deepEqual([claude.engine, claude.today, claude.projectToday, claude.limitsThisWeek], ['claude', 2, 1, 1]);
  assert.ok(claude.paused?.until);
  assert.deepEqual([ollama.engine, ollama.paused], ['ollama', null]);
  assert.equal(engineStatus(state, 'a', Date.parse(claude.paused.until) + 1)[0].paused, null);
});
