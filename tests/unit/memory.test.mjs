import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createMemory } from '../../dist/packages/core/memory.js';
import { createProjectMemory } from '../../dist/packages/core/project-memory.js';
import { openStateStore } from '../../dist/packages/database/storage.js';

test('memory retrieves older relevant entries, limits context and scopes results to repositories', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-memory-'));
  const store = openStateStore(dir);
  try {
    const context = {
      notes: 'Contexte général\n'.repeat(1400) + '\n# Kafka\nLe rééquilibrage déclenche un contrôle.',
      lessons: [...Array.from({ length: 50 }, (_, i) => ({ text: 'Convention générique ' + i })),
        { text: 'Kafka Streams utilise un rééquilibrage coopératif.', repo: 'consumer' },
        { text: 'Kafka rééquilibrage dans le producteur.', repo: 'producer' }],
      journal: [...Array.from({ length: 40 }, (_, i) => ({ text: 'Événement générique ' + i })),
        { text: 'Incident de rééquilibrage dans Kafka.' }],
      repos: [{ id: 'consumer', name: 'Consumer' }], files: ['src/kafka/Reequilibrage.java'],
    };
    for (const memory of [createMemory(store, { embedModel: '' }), createMemory({ ...store, searchMemory: null }, { embedModel: '' })]) {
      await memory.context('other-project', { ...context, notes: 'Kafka propre à un autre projet' });
      const result = await memory.context('project', context);
      assert.match(result.notes, /^# Kafka\nLe rééquilibrage/);
      assert.ok(result.notes.length <= 16_000);
      assert.doesNotMatch(result.notes, /propre à un autre projet/);
      assert.match(result.leçons[0], /coopératif/);
      assert.ok(result.leçons.every(text => !text.includes('producteur')));
      assert.match(result.journal[0], /Incident/);
      assert.deepEqual(result.picks.leçons.slice(0, 1).map(({ position, matched }) => [position, matched]), [[50, true]]);
      assert.equal(result.picks.leçons.at(-1).matched, false, 'les leçons récentes complètent le contexte');
      assert.equal(result.picks.leçons.length, result.leçons.length);
      assert.equal(JSON.stringify(result).includes('picks'), false);
      const updated = await memory.context('project', { ...context, notes: 'Nouvelles notes', lessons: [] });
      assert.equal(updated.notes, 'Nouvelles notes');
      assert.deepEqual(updated.leçons, []);
    }
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Ollama promotes a semantic match in the trace and reuses document embeddings', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-embeddings-'));
  const store = openStateStore(dir);
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const lessons = [...Array.from({ length: 41 }, (_, i) => ({ id: String(i), text: 'Convention générique ' + i })),
    { id: 'older', text: 'Aucun créneau disponible.' }].map(item => ({ ...item, project: 'project', status: 'accepted' }));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/embed');
    assert.equal(options.method, 'POST');
    const { model, input } = JSON.parse(options.body);
    assert.equal(model, 'test-model');
    requests.push(input);
    return Response.json({ embeddings: input.map(text => text === 'planning vide' || text.includes('créneau') ? [1, 0] : [0, 1]) });
  });
  const service = () => createProjectMemory({
    getState: () => ({ lessons, journal: [] }), now: () => '', memoryPath: () => join(dir, 'missing.md'),
    memory: createMemory(store, { embedModel: 'test-model' }),
  });
  const context = await service().memoryContext('project', 'planning vide', []);
  assert.equal(context.leçons[0], lessons.at(-1).text);
  assert.equal(context.leçons.length, 40);
  assert.deepEqual(context.trace.lessons[0], { id: 'older', text: lessons.at(-1).text, matched: true });
  assert.equal(context.trace.lessons[1].matched, false);
  await service().memoryContext('project', 'planning vide', []);
  lessons.at(-1).text = 'Aucun créneau proposé.';
  await service().memoryContext('project', 'planning vide', []);
  assert.deepEqual(requests.map(input => input.length), [17, 16, 10, 1, 2]);
  assert.deepEqual(requests.at(-1), ['planning vide', lessons.at(-1).text]);
});

test('exact paths and directories outrank text and recency within the requested repository', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-paths-'));
  const store = openStateStore(dir);
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const input = {
    notes: '', journal: [], brief: 'planning',
    repos: [{ id: 'app', name: 'App' }], files: [{ repo: 'app', path: './src/planning.js' }],
    lessons: [
      ...Array.from({ length: 60 }, (_, i) => ({ text: 'Planning ' + i })),
      { text: 'Autre dépôt', repo: 'other', files: ['src/planning.js'] },
      { text: 'Même dossier', repo: 'app', files: ['src/dates.js'] },
      { text: 'Ancienne règle', repo: 'app', files: ['src/planning.js'] },
    ],
  };
  for (const backend of [store, { ...store, searchMemory: null }]) {
    const memory = createMemory(backend, { embedModel: '' });
    const result = await memory.context('project', input);
    assert.deepEqual(result.leçons.slice(0, 3), ['Ancienne règle', 'Même dossier', 'Planning 0']);
    assert.equal(result.leçons.length, 40);
    assert.ok(!result.leçons.includes('Autre dépôt'));
    assert.ok(result.picks.leçons[0].matched);

    const multiRepo = await memory.context('project', {
      ...input, repos: [...input.repos, { id: 'other', name: 'Other' }],
    });
    assert.deepEqual(multiRepo.leçons.slice(0, 3), result.leçons.slice(0, 3));
  }
});

test('Ollama timeouts keep completed batches and allow concurrent lexical retrieval', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-batches-'));
  const store = openStateStore(dir);
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const input = {
    notes: '', journal: [], brief: 'planning',
    lessons: Array.from({ length: 18 }, (_, i) => ({ text: i === 17 ? 'Planning hebdomadaire' : 'Convention ' + i })),
  };
  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal, { times: 1 });
  const memory = createMemory(store, { embedModel: 'test-model' });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { input: texts } = JSON.parse(options.body);
    requests.push(texts);
    if (requests.length === 2) {
      const concurrent = await memory.context('project', input);
      assert.equal(concurrent.leçons[0], 'Planning hebdomadaire');
      const cached = await memory.context('project', { ...input, lessons: input.lessons.slice(0, 16) });
      assert.equal(cached.picks.leçons[0].matched, true);
      timeout.abort(new DOMException('Expiration', 'TimeoutError'));
    }
    return Response.json({ embeddings: texts.map(() => [1, 0]) });
  });
  const fallback = await memory.context('project', input);
  assert.equal(fallback.leçons[0], 'Planning hebdomadaire');
  await memory.context('project', input);
  assert.deepEqual(requests.map(texts => texts.length), [17, 2, 1, 3]);
  assert.deepEqual(requests[2], [input.brief]);
  assert.deepEqual(requests[3], [input.brief, 'Convention 16', 'Planning hebdomadaire']);
});

test('the native path index limits both associations and serialized size', async () => {
  const lessons = Array.from({ length: 60 }, (_, i) => ({
    project: 'project', status: 'accepted', text: 'Règle ' + i, files: ['src/file-' + i + '.js'],
  }));
  const service = createProjectMemory({
    getState: () => ({ lessons, journal: [] }), memory: createMemory({}, { embedModel: '' }),
    now: () => '', memoryPath: () => '',
  });
  const getIndex = async () => (await service.memoryContext('project', '', [{ id: 'app', name: 'App' }], [], true)).leçonsParChemin;
  assert.equal(Object.keys(await getIndex()).length, 40);
  lessons[59].files.push(...Array.from({ length: 10 }, (_, i) => 'extra/file-' + i + '.js'));
  const { leçonsParChemin: ranked } = await service.memoryContext('project', '', [{ id: 'app', name: 'App' }],
    [{ repo: 'app', path: 'src/file-59.js' }], true);
  assert.equal(Object.keys(ranked)[0], 'src/file-59.js');
  assert.equal(Object.values(ranked).flat().filter(text => text === 'Règle 59').length, 4);
  assert.equal(Object.keys(ranked).length, 40);
  for (const lesson of lessons) lesson.text = '"'.repeat(300);
  const index = await getIndex();
  assert.ok(Object.keys(index).length > 0 && Object.keys(index).length < 40);
  assert.ok(JSON.stringify(index).length <= 8_000);
});

test('an Ollama failure preserves lexical results and selection flags', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-embeddings-'));
  const store = openStateStore(dir);
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Ollama indisponible'); });
  const input = { notes: '', lessons: [{ text: 'Aucun créneau disponible.' }, { text: 'Planning hebdomadaire.' }], journal: [], brief: 'planning vide' };
  for (const backend of [store, { ...store, searchMemory: null }]) {
    const lexical = await createMemory(backend, { embedModel: '' }).context('project', input);
    const fallback = await createMemory(backend, { embedModel: 'test-model' }).context('project', input);
    assert.deepEqual(fallback, lexical);
    assert.deepEqual(fallback.picks, lexical.picks);
    assert.equal(fallback.leçons[0], 'Planning hebdomadaire.');
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test('files at the repository root do not outrank a lesson that matches the brief', async () => {
  const memory = createMemory({}, { embedModel: '' });
  const result = await memory.context('project', {
    notes: '', journal: [], brief: 'quota abonnement', repos: [{ id: 'app', name: 'App' }], files: ['server.mjs'],
    lessons: [
      ...Array.from({ length: 45 }, (_, i) => ({ text: 'Convention ' + i, files: ['module-' + i + '.mjs'] })),
      { text: 'Le quota reprend après le reset', files: ['lib/quota.mjs'] },
      { text: 'Règle exacte', files: ['server.mjs'] },
    ],
  });
  assert.deepEqual(result.leçons.slice(0, 2), ['Règle exacte', 'Le quota reprend après le reset']);
  assert.equal(result.picks.leçons.filter(item => item.matched).length, 2);
});

test('an Ollama too slow for a whole batch still fills the cache over successive searches', async t => {
  const cache = new Map();
  const store = { readEmbedding: (_, kind, hash) => cache.get(kind + hash),
    saveEmbeddings: (_, model, entries) => entries.forEach(({ kind, hash, vector }) => cache.set(kind + hash, JSON.stringify(vector))) };
  let timeout;
  t.mock.method(AbortSignal, 'timeout', () => (timeout = new AbortController()).signal);
  const sizes = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { input } = JSON.parse(options.body);
    sizes.push(input.length);
    if (input.length > 5) {
      timeout.abort(new DOMException('Expiration', 'TimeoutError'));
      throw timeout.signal.reason;
    }
    return Response.json({ embeddings: input.map(() => [1, 0]) });
  });
  const memory = createMemory(store, { embedModel: 'slow' });
  const input = { notes: '', journal: [], brief: 'planning', lessons: Array.from({ length: 10 }, (_, i) => ({ text: 'Convention ' + i })) };
  for (let search = 0; search < 3; search++) await memory.context('project', input);
  assert.deepEqual(sizes, [11, 9, 5, 4, 2]);
  assert.equal(cache.size, 10);
});
