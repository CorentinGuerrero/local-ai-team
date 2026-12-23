import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { handle } from '../../dist/apps/mcp/main.js';
import { openStateStore } from '../../dist/packages/database/storage.js';

test('the MCP server finds the project from the working directory, serves its memory and proposes lessons for validation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-mcp-'));
  const cwd = process.cwd();
  t.after(async () => {
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  });
  const port = String(41000 + Math.floor(Math.random() * 2000));
  Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: join(dir, 'data'), PORT: port });
  const repo = join(dir, 'planning');
  await mkdir(join(repo, 'src'), { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '-q']);
  await writeFile(join(repo, 'README.md'), '# Planning\n');

  const project = 'planning-project';
  const data = join(dir, 'data');
  await mkdir(data);
  const store = openStateStore(data);
  store.save({
    projects: [{ id: project, name: 'Planning' }],
    repos: [{ id: 'other', project, name: 'acme/other' }], agents: [], schedules: [], runs: [], inbox: [], tasks: [],
    lessons: [
      { id: 'outside', project, repo: 'other', status: 'accepted', text: 'Règle externe', files: ['src/planning.js'] },
      { id: 'sibling', project, status: 'accepted', text: 'Règle du dossier', files: ['src/calendar.js'] },
      { id: 'exact', project, status: 'accepted', text: 'Règle exacte', files: ['src/planning.js'] },
    ],
    journal: [{ id: 'decision', project, kind: 'decision', date: '2026-01-01T10:00:00Z',
      title: 'Format du planning', detail: 'Les semaines commencent le lundi.' }],
  });
  store.close();
  const { app } = await import('../support/api.mjs');
  const base = 'http://127.0.0.1:' + port;
  const server = app.getHttpServer();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    const response = await app.inject({ method: options?.method || 'GET', url: target.pathname + target.search,
      headers: { host: target.host, ...options?.headers }, payload: options?.body });
    return new Response(response.body, { status: response.statusCode });
  });
  const act = async payload => {
    const response = await fetch(base + '/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(payload) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  await act({ project, action: 'repo', name: 'acme/planning', path: repo });
  await act({ project, action: 'lessonAdd', text: 'Le planning vide affiche « Jour de repos ».' });
  await act({ project, action: 'memory', text: '# Architecture\nLe calcul du planning vit dans src/planning.js.' });

  process.chdir(join(repo, 'src'));
  let next = 1;
  const call = async (method, params) => {
    const id = next++;
    const message = await handle({ jsonrpc: '2.0', id, method, params });
    assert.equal(message.id, id);
    return message;
  };

  const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.deepEqual((await call('tools/list')).result.tools.map(tool => tool.name), ['project_memory', 'list_lessons', 'propose_lesson']);

  const memory = (await call('tools/call', { name: 'project_memory', arguments: { task: 'Afficher le planning vide', files: ['src/planning.js'] } })).result;
  assert.equal(memory.isError, undefined, memory.content[0].text);
  assert.match(memory.content[0].text, /# Mémoire de Planning · acme\/planning/);
  assert.match(memory.content[0].text, /Jour de repos.*\(pertinent\)/);
  assert.doesNotMatch(memory.content[0].text, /Règle externe/);
  assert.match(memory.content[0].text, /# Architecture\nLe calcul du planning vit dans src\/planning\.js\./);
  assert.match(memory.content[0].text, /Format du planning — Les semaines commencent le lundi\./);
  const audited = await (await fetch(base + '/api/memory/context?' + new URLSearchParams({ project }))).json();
  assert.equal(audited.trace.notes[0].excerpt, 'Architecture');
  assert.equal(audited.trace.journal[0].title, 'Format du planning');

  const relative = (await call('tools/call', { name: 'project_memory', arguments: { task: 'Ajuster le calendrier', files: ['./src/planning.js'] } })).result;
  assert.match(relative.content[0].text, /## Leçons validées\n\n- Règle exacte \(pertinent\)/);

  const proposed = (await call('tools/call', { name: 'propose_lesson', arguments: { text: 'Les dates passent par `src/dates.js`.' } })).result;
  assert.match(proposed.content[0].text, /après validation/);
  const lessons = (await call('tools/call', { name: 'list_lessons', arguments: {} })).result.content[0].text;
  assert.match(lessons, /Jour de repos/);
  assert.doesNotMatch(lessons, /Règle externe/);
  assert.doesNotMatch(lessons, /dates\.js/, 'une leçon proposée attend la validation');
  assert.match(lessons, /1 leçon\(s\) attendent une validation/);
  const state = await (await fetch(base + '/api/state')).json();
  const pending = state.lessons.find(item => item.status === 'pending');
  assert.deepEqual([pending.origin, pending.files, pending.repo], ['Session d’agent (MCP)', ['src/dates.js'], state.repos.find(item => item.name === 'acme/planning').id]);
  const duplicate = (await call('tools/call', { name: 'propose_lesson', arguments: { text: 'Les dates passent par `src/dates.js`.' } })).result;
  assert.equal(duplicate.isError, true);

  const unknown = (await call('tools/call', { name: 'project_memory', arguments: { task: 'x', project: 'Inconnu' } })).result;
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /Projet inconnu/);
  assert.equal((await call('resources/list')).error.code, -32601);

  await t.test('the MCP executable serves project memory over stdio and HTTP', { timeout: 10_000 }, async t => {
    const listening = once(server, 'listening');
    server.listen(Number(port), '127.0.0.1');
    try {
      await listening;
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('Loopback socket unavailable: ' + error.code);
      throw error;
    }
    t.after(() => new Promise(resolve => server.close(resolve)));
    const child = spawn(process.execPath, [fileURLToPath(new URL('../../dist/apps/mcp/main.js', import.meta.url))], {
      cwd: join(repo, 'src'),
      env: { ...process.env, PORT: '1', LOCAL_AI_TEAM_PORT: port },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const closed = once(child, 'close');
    t.after(async () => { child.kill(); await closed; });
    const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const send = async (id, method, params) => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      const { value } = await replies.next();
      assert.ok(value, 'the executable sent no response');
      const response = JSON.parse(value);
      assert.equal(response.id, id);
      return response.result;
    };
    const initialized = await send(1, 'initialize', { protocolVersion: '2025-06-18' });
    assert.equal(initialized.protocolVersion, '2025-06-18');
    const result = await send(2, 'tools/call', { name: 'project_memory', arguments: { task: 'planning' } });
    assert.equal(result.isError, undefined, result.content[0].text);
    assert.match(result.content[0].text, /Les semaines commencent le lundi/);
    child.stdin.end();
    assert.deepEqual(await closed, [0, null]);
  });
});

test('MCP rejects malformed JSON-RPC requests before contacting the service', async () => {
  for (const input of [null, [], 42, { jsonrpc: '2.0', method: false }]) {
    const response = await handle(input);
    assert.equal(response.error.code, -32600);
  }
  const response = await handle({ jsonrpc: '2.0', id: 0, method: 'tools/call',
    params: { name: 'propose_lesson', arguments: { files: 'README.md' } } });
  assert.equal(response.id, 0);
  assert.equal(response.error.code, -32602);
});
