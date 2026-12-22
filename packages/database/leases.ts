import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

const ttl = 30_000;
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

// The API never writes application state. Ownership is checked inside the
// transaction of every write, including callbacks arriving after a restart.
export function acquireWorker(db, clock = Date.now) {
  const owner = randomUUID();
  const scope = new AsyncLocalStorage<{ collection: string, id: string, attempt: string }>();
  const current = db.prepare('SELECT * FROM worker_owner WHERE singleton=1');
  db.exec('BEGIN IMMEDIATE');
  try {
    const previous = current.get();
    if (previous && previous.expires > clock() && alive(previous.pid)) {
      throw new Error('Un worker utilise déjà ce répertoire de données.');
    }
    db.prepare('INSERT OR REPLACE INTO worker_owner VALUES (1,?,?,?)').run(owner, process.pid, clock() + ttl);
    db.exec('UPDATE job_claims SET expires=0 WHERE expires<>0');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const take = db.prepare(`INSERT INTO job_claims (collection,id,owner,attempt,expires)
    SELECT collection,id,?,1,? FROM state_entities WHERE collection=? AND id=? AND status='queued'
    ON CONFLICT(collection,id) DO UPDATE SET owner=excluded.owner,attempt=attempt+1,expires=excluded.expires
    WHERE job_claims.expires=0 RETURNING attempt`);
  const valid = db.prepare('SELECT 1 FROM job_claims WHERE owner=? AND collection=? AND id=? AND attempt=? AND expires>?');
  const release = db.prepare('UPDATE job_claims SET expires=0 WHERE owner=? AND collection=? AND id=? AND attempt=?');
  function check() {
    const active = current.get();
    if (active?.owner !== owner || active.expires <= clock()) throw new Error('Réservation du worker expirée.');
    const job = scope.getStore();
    if (job && !valid.get(owner, job.collection, job.id, job.attempt, clock())) throw new Error('Tentative expirée.');
  }
  function exclusive(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      check();
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    check,
    heartbeat: () => exclusive(() => {
      const expires = clock() + ttl;
      db.prepare('UPDATE worker_owner SET expires=? WHERE owner=?').run(expires, owner);
      db.prepare('UPDATE job_claims SET expires=? WHERE owner=? AND expires>0').run(expires, owner);
    }),
    claim: (collection, id) => exclusive(() => {
      const row = take.get(owner, clock() + ttl, collection, id);
      return row && { collection, id, attempt: row.attempt };
    }),
    run: (job, fn) => scope.run(job, fn),
    outside: fn => scope.exit(fn),
    release: job => release.run(owner, job.collection, job.id, job.attempt),
    close: () => db.prepare('DELETE FROM worker_owner WHERE owner=?').run(owner),
  };
}
