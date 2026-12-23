import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryBlocked, deliveryMetrics, transitionAutomation } from '../../dist/packages/development/delivery.js';

const timestamp = '2026-11-27T16:00:00.000Z';
const now = () => timestamp;

test('an automation result cannot overwrite a cancellation or a newer attempt', async () => {
  const expected = { status: 'ready', candidate: 'old', attempt: 1, automatic: { policy: 'p', stage: 'waiting' } };
  const current = structuredClone(expected);
  let complete;
  const response = new Promise(resolve => { complete = resolve; });
  const apply = response.then(() => transitionAutomation(current, expected, { stage: 'error' }, now));
  current.status = 'canceled';
  complete();
  assert.equal(await apply, false);
  assert.equal(current.automatic.stage, 'waiting');
  Object.assign(current, { status: 'ready', candidate: 'new', attempt: 2 });
  assert.equal(transitionAutomation(current, expected, { stage: 'error' }, now), false);
  const resumed = structuredClone(current);
  current.automatic.extra = 'added during check';
  assert.equal(transitionAutomation(current, resumed, { stage: 'blocked' }, now), true);
  assert.equal(current.automatic.extra, 'added during check');
  assert.equal(current.blockedSince, timestamp);
  assert.equal(transitionAutomation(current, resumed, { stage: 'error' }, now), false);
});

test('delivery metrics count blocked, replaced and canceled tasks once and use the last merge date', () => {
  const task = { kind: 'code', requestedAt: '2026-11-27T12:00:00.000Z', status: 'ready' };
  const delivered = { ...task, patches: [{ id: 'one', sha: 'a' }, { id: 'two', sha: 'b' }],
    review: { verdict: 'ready' }, interventions: 2, outcomes: {
      one: { state: 'merged', head: 'a', date: '2026-11-27T13:00:00.000Z' },
      two: { state: 'merged', head: 'b', date: '2026-11-27T14:00:00.000Z' },
    } };
  const closed = { ...task, publication: { state: 'done' }, outcomes: { one: { state: 'closed' } }, blockedSince: timestamp };
  const replaced = { ...closed, replacedAt: timestamp };
  const canceled = { ...closed, status: 'canceled' };
  const waiting = { ...task, automatic: { stage: 'waiting' }, publication: { state: 'done' } };
  assert.deepEqual([closed, replaced, canceled, waiting].map(deliveryBlocked), [true, false, false, false]);
  assert.deepEqual(deliveryMetrics([delivered, closed, replaced, canceled, waiting], Date.parse(timestamp)), {
    total: 1, median: 2 * 3_600_000, averageInterventions: 2, unchanged: 1,
    launched: 5, merged: 1, blocked: 1, canceled: 1, replaced: 1, inProgress: 1, oldestBlockedAt: timestamp,
  });
});
