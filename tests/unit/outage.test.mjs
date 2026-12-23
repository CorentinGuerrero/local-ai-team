import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnose } from '../../dist/apps/api/outage.js';

test('a stopped worker is explained by its error, its signal or its silence', () => {
  const now = 1_000_000;
  const reason = outage => diagnose({ since: now, attempts: 1, ...outage }, 0, now).reason;
  assert.match(reason({ detail: 'Un worker utilise déjà ce répertoire de données.' }), /autre copie/);
  assert.match(reason({ detail: 'write failed', code: 'ENOSPC' }), /disque est plein/);
  assert.match(reason({ detail: 'attempt to write a readonly database' }), /accessible en écriture/);
  assert.match(reason({ detail: 'database disk image is malformed' }), /illisible/);
  assert.match(reason({ detail: 'Réservation du worker expirée.' }), /autre worker a repris/);
  assert.match(reason({ signal: 'SIGABRT' }), /manqué de mémoire/);
  assert.match(reason({ signal: 'SIGKILL' }), /arrêté de force/);
  assert.match(reason({ detail: 'x is not a function', exit: 1 }), /erreur inattendue/);
  assert.deepEqual(diagnose({ since: now - 65_000, attempts: 4, nextAt: now + 2500, detail: 'panne' }, 0, now).seconds, 65);
  assert.equal(diagnose({ since: now, attempts: 4, nextAt: now + 2500 }, 0, now).retrySeconds, 3);
  const silent = diagnose(undefined, now - 10_000, now);
  assert.match(silent.reason, /ne répond plus/);
  assert.deepEqual([silent.seconds, silent.attempts], [10, 0]);
});
