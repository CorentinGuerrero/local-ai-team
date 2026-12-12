import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { produce } from '../core/draft.mjs';
import { keptJournalEntries, splitHistory } from '../core/history.mjs';
import { openStateStore } from '../core/storage.mjs';
import { dailyBlock, startUsage, usageSummary, withUsage } from '../core/usage.mjs';

test('an update copies only what it changes and leaves the previous state intact', () => {
  const base = { tasks: [{ id: 'a', events: [] }, { id: 'b', events: [] }], runs: [{ id: 'r' }] };
  const original = structuredClone(base);
  const next = produce(base, draft => {
    draft.tasks.find(task => task.id === 'b').events.push({ label: 'x' });
    draft.journal ||= [];
    draft.journal.unshift({ id: 'j' });
    draft.runs = [{ id: 'new' }, ...draft.runs];
  });
  assert.deepEqual(base, original);
  assert.equal(next.tasks[0], base.tasks[0]);
  assert.equal(next.runs[1], base.runs[0]);
  assert.notEqual(next.tasks[1], base.tasks[1]);
  assert.deepEqual(structuredClone(next).tasks[1].events, [{ label: 'x' }]);
  assert.equal(produce(next, () => {}), next);
});

test('the daily limit is not a provider quota and lasts until the next local day', () => {
  let state = { projects: [{ id: 'a', budget: { dailyCalls: 1 } }, { id: 'b' }], usage: [] };
  const context = { getState: () => state, commit(update) { state = produce(state, update); },
    project: 'a', id: 'm', now: () => new Date().toISOString() };
  const agent = { id: 'agent', cli: 'claude' };
  withUsage(context, () => startUsage(agent, 'brief')('ok'));
  assert.throws(() => withUsage(context, () => startUsage(agent, 'brief')), error => {
    assert.equal(error.quota, undefined);
    assert.equal(error.daily.daily, true);
    assert.ok(Date.parse(error.daily.until) > Date.now());
    return true;
  });
  assert.equal(state.engineQuota, undefined);
  assert.equal(dailyBlock(state, 'a'), true);
  assert.equal(dailyBlock(state, 'b'), false);
  assert.equal(dailyBlock(state, 'a', Date.now() + 2 * 86_400_000), false);
});

test('old usage and journal entries move to the archive without changing statistics, and stay searchable', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-history-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = openStateStore(dir);
  t.after(() => store.close());
  const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const call = id => ({ id, project: 'p', date: old, mission: 'm', agent: 'a', engine: 'claude', model: 'x', input: 2, output: 3, usd: null, pending: false });
  const state = { projects: [{ id: 'p' }], usage: [call('1'), call('2')],
    journal: Array.from({ length: keptJournalEntries + 1 }, (_, index) => ({ id: 'j' + index, project: 'p', kind: 'mission', date: old,
      title: index === keptJournalEntries ? 'Incident zanzibar' : 'Événement ' + index })) };
  const expected = usageSummary(state.usage, []);
  store.save(state);
  const split = splitHistory(state);
  store.save(split.state, { archive: split.archive });
  assert.deepEqual(store.load().usage, []);
  assert.equal(store.load().journal.length, keptJournalEntries);
  assert.deepEqual(usageSummary(store.usageHistory(), []), expected);
  assert.deepEqual([store.usageHistory().length, store.usageHistory()[0].input], [1, 4]);
  assert.deepEqual(store.searchArchive('p', '"zanzibar"').map(entry => entry.id), ['j' + keptJournalEntries]);
  store.save(split.state, { archive: { removed: ['p'] } });
  assert.deepEqual([store.usageHistory(), store.searchArchive('p', '"zanzibar"')], [[], []]);
});

test('after a restart, a mission interrupted at any step is queued to resume there', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-steps-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const steps = { prepare: 'building', develop: 'building', test: 'testing', review: 'reviewing', publish: 'reviewing' };
  const store = openStateStore(dir);
  store.save({ projects: [{ id: 'p', name: 'P' }], repos: [], agents: [], schedules: [], runs: [], inbox: [], journal: [], lessons: [],
    tasks: Object.entries(steps).map(([step, status]) => ({ id: step, step, status, project: 'p', kind: 'code', title: step,
      repos: [], reviewer: 'lead', events: [], date: new Date().toISOString() })) });
  store.close();
  process.env.LOCAL_AI_TEAM_DATA_DIR = dir;
  const { server } = await import('../server.mjs');
  for (const step of Object.keys(steps)) {
    const task = await new Promise(done => {
      const req = Object.assign(Readable.from([]), { method: 'GET', url: '/api/task?project=p&id=' + step, headers: { host: 'localhost:4317' } });
      server.emit('request', req, { setHeader() {}, writeHead() {}, end(body) { done(JSON.parse(body)); } });
    });
    assert.deepEqual([task.status, task.resumeFrom, task.error], ['queued', step, null]);
  }
});
