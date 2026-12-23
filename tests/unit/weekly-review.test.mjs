import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyReview } from '../../dist/packages/development/delivery.js';

const current = Date.parse('2026-12-15T12:00:00.000Z');
const ago = days => new Date(current - days * 86_400_000).toISOString();
const mission = (id, requested, mergedAt, extra = {}) => ({ id, project: 'p', kind: 'code', title: 'Mission ' + id, requestedAt: ago(requested),
  patches: mergedAt === undefined ? undefined : [{ id: 'a', sha: 's' }],
  outcomes: mergedAt === undefined ? undefined : { a: { state: 'merged', head: 's', date: ago(mergedAt) } }, ...extra });

test('the weekly review compares the last 7 days with the previous week and links each result', () => {
  const tasks = [mission('t1', 2, 1), mission('t2', 3), mission('t3', 9, 8), mission('t4', 20, 19),
    mission('other', 1, 1, { project: 'q' }), mission('secret', 1, 1, { confidential: true, title: 'faille X' })];
  const runs = [
    { id: 'o1', project: 'p', title: 'Objectif', objective: { completedAt: ago(1), verification: 'ok' } },
    { id: 'o2', project: 'p', title: 'Sans preuve', objective: { completedAt: ago(1) } },
    { id: 'o3', project: 'p', title: 'Ancien', objective: { completedAt: ago(10), verification: 'ok' } },
  ];
  const review = weeklyReview(tasks, runs, 'p', current);
  assert.equal(review.enough, true);
  assert.deepEqual([review.current.launched, review.current.merged, review.current.verified], [2, 1, 1]);
  assert.deepEqual([review.previous.launched, review.previous.merged, review.previous.verified], [1, 1, 1]);
  assert.deepEqual(review.change, { launched: 1, merged: 0, verified: 0 });
  assert.deepEqual(review.current.items.verified, [{ type: 'objective', id: 'o1', title: 'Objectif' }]);
  assert.deepEqual(review.current.items.merged, [{ type: 'mission', id: 't1', title: 'Mission t1' }]);
});

test('the weekly review reports insufficient data and hides confidential titles', () => {
  const empty = weeklyReview([], [], 'p', current);
  assert.equal(empty.enough, false);
  assert.deepEqual(empty.change, { launched: 0, merged: 0, verified: 0 });
  assert.deepEqual(empty.needsAttention, []);
  assert.equal('savings' in empty, false);
  const failed = [mission('f', 1, undefined, { status: 'failed', confidential: true, title: 'secret' }),
    mission('g', 1, undefined, { status: 'failed' })];
  const hidden = weeklyReview(failed, [{ id: 'oc', project: 'p', confidential: true, title: 'secret', objective: { completedAt: ago(1), verification: 'ok' } }], 'p', current);
  assert.deepEqual(hidden.needsAttention, [{ type: 'mission', id: 'g', title: 'Mission g' }]);
  assert.equal(hidden.current.verified, 0);
  assert.equal(JSON.stringify(hidden).includes('"f"'), false);
  // Boundary: exactly 7 days ago belongs to the current week; missing or invalid dates are ignored.
  const edge = [mission('e', 7, 7), { id: 'x', project: 'p', kind: 'code', requestedAt: 'n/a' }];
  assert.equal(weeklyReview(edge, [], 'p', current).current.launched, 1);
});
