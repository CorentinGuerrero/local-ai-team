import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openStateStore } from '../../dist/packages/database/storage.js';
import { snapshotDatabase } from '../../dist/packages/database/snapshot.js';
import { migrateDatabase } from '../../dist/packages/database/migrate.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lat-db-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('baseline adoption and restore preserve ordered JSON, archive search, usage and vectors', t => {
  const dir = fixture(t);
  const path = join(dir, 'atelier.sqlite');
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('../../packages/database/migrations/001-initial.sql', import.meta.url), 'utf8'));
  db.exec(`
    INSERT INTO state_metadata VALUES ('collections', '["tasks","projects"]');
    INSERT INTO state_entities VALUES ('tasks','a','p',NULL,NULL,0,'{"id":"a","project":"p"}'),
      ('tasks','b','p',NULL,NULL,-1,'{"id":"b","project":"p"}'),
      ('projects','p',NULL,NULL,NULL,0,'{"id":"p"}');
    INSERT INTO memory_embeddings VALUES ('p','note','hash','model','[0.1,0.2]');
    INSERT INTO usage_daily VALUES ('p','2026-01-01','a','dev','local','model','2026-01-01',2,5,4,0,NULL);
  `);
  const expected = db.prepare("SELECT data FROM state_entities WHERE collection='tasks' ORDER BY position")
    .all().map(row => JSON.parse(row.data));
  const vector = db.prepare("SELECT vector FROM memory_embeddings WHERE project='p'").get().vector;
  db.close();
  const backup = snapshotDatabase(path, join(dir, 'backup'));
  assert.equal(statSync(backup).mode & 0o777, 0o600);
  assert.throws(() => snapshotDatabase(path, join(dir, 'backup')), { code: 'EEXIST' });
  for (let i = 0; i < 2; i++) {
    const store = openStateStore(dir);
    try {
      const state = store.load();
      assert.deepEqual(state.tasks, expected);
      assert.equal(store.readEmbedding('p', 'note', 'hash', 'model'), vector);
      assert.equal(store.readEmbedding('other', 'note', 'hash', 'model'), undefined);
      assert.equal(store.usageHistory()[0].calls, 2);
      if (!i) store.save(state, { archive: { journal: [{ id: 'j', project: 'p', title: 'Reprise' }] } });
      assert.equal(store.searchArchive('p', '"reprise"')[0].id, 'j');
    } finally { store.close(); }
  }
  const upgraded = new DatabaseSync(path, { readOnly: true });
  assert.equal(upgraded.prepare('SELECT count(*) AS n FROM schema_migrations').get().n, 2);
  upgraded.close();
  snapshotDatabase(backup, join(dir, 'restored'));
  const restored = openStateStore(join(dir, 'restored'));
  assert.deepEqual(restored.load().tasks, expected);
  assert.deepEqual(restored.searchArchive('p', '"reprise"'), []);
  restored.close();
});

test('failed baseline rolls back DDL and preserves the original rows', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE state_metadata (key TEXT PRIMARY KEY, incompatible TEXT); INSERT INTO state_metadata VALUES ('key','original')");
  assert.throws(() => migrateDatabase(db), /incompatible/);
  assert.equal(db.prepare('SELECT incompatible FROM state_metadata').get().incompatible, 'original');
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('schema_migrations','state_entities')").get().n, 0);
  db.close();
});

test('unknown migration versions are refused before changing the schema', () => {
  const db = new DatabaseSync(':memory:');
  migrateDatabase(db);
  db.exec("INSERT INTO schema_migrations VALUES (3,'future')");
  assert.throws(() => migrateDatabase(db), /inconnue/);
  assert.equal(db.prepare('SELECT max(version) AS n FROM schema_migrations').get().n, 3);
  db.close();
});
