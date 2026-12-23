import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { acquireWorker } from '../../dist/packages/database/leases.js';
import { migrateDatabase } from '../../dist/packages/database/migrate.js';
import { reviewDecision } from '../../dist/packages/missions/lifecycle.js';

test('exclusive scheduler, renewal, fencing of stale writes and retry after expiry', t => {
  const dir = mkdtempSync(join(tmpdir(), 'lat-claim-'));
  const [a,b] = [1,2].map(() => new DatabaseSync(join(dir, 'test.sqlite')));
  t.after(() => { a.close(); b.close(); rmSync(dir, { recursive: true }); });
  migrateDatabase(a);
  a.exec("INSERT INTO state_entities VALUES ('tasks','t','p',NULL,'queued',0,'{}')");
  let time = 0;
  const first = acquireWorker(a, () => time);
  assert.throws(() => acquireWorker(b, () => time), /déjà/);
  const job = first.claim('tasks','t');
  assert.equal(first.claim('tasks','t'), undefined);
  time += 20000;
  first.heartbeat();
  time += 20000;
  first.run(job, first.check);
  time += 20000;
  // Late, but not replaced: its writes and its mission go on, and its heartbeat protects it again.
  first.run(job, first.check);
  first.heartbeat();
  assert.throws(() => acquireWorker(b, () => time), /déjà/);
  time += 40000;
  const second = acquireWorker(b, () => time);
  const next = second.claim('tasks','t');
  assert.equal(next.attempt, job.attempt + 1);
  first.release(job);
  assert.throws(first.check, /expirée/);
  assert.throws(first.heartbeat, /expirée/);
  assert.throws(() => first.run(job, first.check), /expirée/);
  second.run(next, second.check);
  second.release(next);
  assert.throws(() => second.run(next, second.check), /expirée/);
  b.exec("UPDATE state_entities SET status='canceled'");
  assert.equal(second.claim('tasks','t'), undefined);
});

test('reviewing stops at zero, corrects below budget and pauses on the limit', () => {
  assert.equal(reviewDecision(true, false, 0, 0), 'human');
  assert.equal(reviewDecision(true, false, 4, 5), 'correct');
  assert.equal(reviewDecision(true, false, 5, 5), 'human');
  assert.equal(reviewDecision(false, false, 5, 5), 'stop');
});
