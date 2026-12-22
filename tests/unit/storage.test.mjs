import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openStateStore } from '../../dist/packages/database/storage.js';

test('a fresh SQLite store starts empty and survives reopening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-sqlite-'));
  try {
    let store = openStateStore(dir);
    const state = store.load();
    assert.deepEqual(state.projects, []);
    state.projects.push({ id: 'real', name: 'Mon projet', sample: false });
    state.tasks.push({ id: 'native', project: 'real', status: 'testing', containerOnlyTests: true });
    store.save(state);
    store.close();
    assert.equal((await readFile(join(dir, 'local-ai-team.sqlite'))).subarray(0, 16).toString(), 'SQLite format 3\0');
    store = openStateStore(dir);
    assert.deepEqual(store.load(), state);
    store.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('successive saves from one store keep SQLite in step with additions, edits, moves and removals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-sqlite-cache-'));
  try {
    let store = openStateStore(dir);
    const state = store.load();
    state.projects.push({ id: 'a', name: 'A' }, { id: 'b', name: 'B' });
    state.theme = 'clair';
    store.save(state);
    state.projects[0].name = 'A modifié';
    state.projects.unshift({ id: 'c', name: 'C' });
    state.projects.reverse();
    delete state.theme;
    store.save(structuredClone(state));
    state.projects = state.projects.filter(project => project.id !== 'b');
    store.save(structuredClone(state));
    store.close();
    store = openStateStore(dir);
    assert.deepEqual(store.load(), state);
    store.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('legacy migration preserves real projects and leaves the original backup intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-migrate-'));
  try {
    const legacy = {
      projects: [{ id: 'sample', sample: true }, { id: 'real', name: 'Mon projet', sample: false }],
      repos: [{ id: 'r1', project: 'sample' }, { id: 'r2', project: 'real', path: '/repo' }],
      agents: [{ id: 'a1', project: 'sample' }, { id: 'a2', project: 'real' }],
      schedules: [{ id: 's1', project: 'sample' }, { id: 's2', project: 'real' }],
      runs: [{ id: 'run1', project: 'sample' }, { id: 'run2', project: 'real' }],
      inbox: [{ id: 'i1', project: 'sample' }, { id: 'i2', project: 'real' }],
      tasks: [{ id: 't1', project: 'sample' }, { id: 't2', project: 'real' }],
      queueOrder: 42,
    };
    const original = JSON.stringify(legacy);
    await writeFile(join(dir, 'atelier.json'), original);
    let store = openStateStore(dir);
    const migrated = store.load();
    for (const key of ['projects', 'repos', 'agents', 'schedules', 'runs', 'inbox', 'tasks']) {
      assert.equal(migrated[key].length, 1, key);
      assert.equal(migrated[key][0].id, key === 'projects' ? 'real' : legacy[key][1].id);
    }
    assert.equal(migrated.queueOrder, 42);
    store.save(migrated);
    store.close();
    assert.equal(await readFile(join(dir, 'atelier.json'), 'utf8'), original);
    await writeFile(join(dir, 'atelier.json'), 'invalid');
    store = openStateStore(dir);
    assert.deepEqual(store.load(), migrated);
    store.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('invalid legacy data fails rather than starting with an empty state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-invalid-'));
  try {
    await writeFile(join(dir, 'atelier.json'), '{"projects":[]}');
    const store = openStateStore(dir);
    assert.throws(() => store.load(), /Données historiques invalides/);
    store.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the legacy SQLite snapshot migrates in place to ordered entities and saves subsequent changes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-migrate-sqlite-'));
  const path = join(dir, 'atelier.sqlite');
  try {
    const legacy = new DatabaseSync(path);
    legacy.exec('CREATE TABLE state (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    const original = { projects: [{ id: 'p', autonomy: { label: 'atelier-ready' } }],
      tasks: [{ id: 't2', project: 'p', status: 'ready' }, { id: 't1', project: 'p', status: 'queued' }],
      lessons: [], journal: [{ id: 'j1', project: 'p', title: 'Journal existant' }], queueOrder: 11 };
    legacy.prepare('INSERT INTO state VALUES (1, ?)').run(JSON.stringify(original));
    legacy.close();

    const store = openStateStore(dir);
    const state = store.load();
    assert.deepEqual(state, original);
    state.tasks.reverse();
    state.tasks.splice(1, 0, { id: 't3', project: 'p', status: 'failed' });
    state.journal.unshift({ id: 'j2', project: 'p', title: 'Autre événement' });
    store.save(state);
    store.close();

    const reopened = openStateStore(dir);
    assert.deepEqual(reopened.load(), state);
    reopened.close();
    const migrated = new DatabaseSync(path, { readOnly: true });
    assert.equal(migrated.prepare("SELECT name FROM sqlite_master WHERE name = 'state'").get(), undefined);
    assert.deepEqual(migrated.prepare("SELECT id FROM state_entities WHERE collection = 'tasks' AND project = 'p' ORDER BY position").all().map(row => row.id), ['t1', 't3', 't2']);
    assert.deepEqual(migrated.prepare("SELECT position FROM state_entities WHERE collection = 'journal' ORDER BY position").all().map(row => row.position), [-1, 0]);
    migrated.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
