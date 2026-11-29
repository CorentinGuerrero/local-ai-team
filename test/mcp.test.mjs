import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('the MCP server finds the project from the working directory, serves its memory and proposes lessons for validation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const port = String(41000 + Math.floor(Math.random() * 2000));
  Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: join(dir, 'data'), PORT: port });
  const repo = join(dir, 'planning');
  await mkdir(join(repo, 'src'), { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '-q']);
  await writeFile(join(repo, 'README.md'), '# Planning\n');

  const { server } = await import('../server.mjs');
  await new Promise(done => server.listen(Number(port), '127.0.0.1', done));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + port;
  const act = async payload => {
    const response = await fetch(base + '/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(payload) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const { id: project } = await act({ action: 'project', name: 'Planning' });
  await act({ project, action: 'repo', name: 'acme/planning', path: repo });
  await act({ project, action: 'lessonAdd', text: 'Le planning vide affiche « Jour de repos ».' });
  await act({ project, action: 'memory', text: '# Architecture\nLe calcul du planning vit dans src/planning.js.' });

  const child = spawn(process.execPath, [fileURLToPath(new URL('../mcp-server.mjs', import.meta.url))], {
    cwd: join(repo, 'src'), env: { ...process.env, LOCAL_AI_TEAM_PORT: port }, stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const answers = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let next = 1;
  const call = async (method, params) => {
    const id = next++;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    const { value } = await answers.next();
    const message = JSON.parse(value);
    assert.equal(message.id, id);
    return message;
  };

  const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  assert.deepEqual((await call('tools/list')).result.tools.map(tool => tool.name), ['project_memory', 'list_lessons', 'propose_lesson']);

  const memory = (await call('tools/call', { name: 'project_memory', arguments: { task: 'Afficher le planning vide', files: ['src/planning.js'] } })).result;
  assert.equal(memory.isError, undefined, memory.content[0].text);
  assert.match(memory.content[0].text, /# Mémoire de Planning · acme\/planning/);
  assert.match(memory.content[0].text, /Jour de repos.*\(pertinent\)/);
  assert.match(memory.content[0].text, /Architecture/);

  const proposed = (await call('tools/call', { name: 'propose_lesson', arguments: { text: 'Les dates passent par `src/dates.js`.' } })).result;
  assert.match(proposed.content[0].text, /après validation/);
  const lessons = (await call('tools/call', { name: 'list_lessons', arguments: {} })).result.content[0].text;
  assert.match(lessons, /Jour de repos/);
  assert.doesNotMatch(lessons, /dates\.js/, 'une leçon proposée attend la validation');
  assert.match(lessons, /1 leçon\(s\) attendent une validation/);
  const state = await (await fetch(base + '/api/state')).json();
  const pending = state.lessons.find(item => item.status === 'pending');
  assert.deepEqual([pending.origin, pending.files, pending.repo], ['Session d’agent (MCP)', ['src/dates.js'], state.repos[0].id]);
  const duplicate = (await call('tools/call', { name: 'propose_lesson', arguments: { text: 'Les dates passent par `src/dates.js`.' } })).result;
  assert.equal(duplicate.isError, true);

  const unknown = (await call('tools/call', { name: 'project_memory', arguments: { task: 'x', project: 'Inconnu' } })).result;
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /Projet inconnu/);
  assert.equal((await call('resources/list')).error.code, -32601);
});
