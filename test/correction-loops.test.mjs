import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

test('corrections run on their own, pause every five loops and stop on approval or cancellation', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-loops-'));
  const previous = { ...process.env };
  t.after(async () => {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    await rm(tmp, { recursive: true, force: true });
  });
  const bin = join(tmp, 'bin');
  const verdict = join(tmp, 'verdict');
  const hold = join(tmp, 'hold');
  await mkdir(bin);
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const fs = await import('node:fs/promises');
const read = path => fs.readFile(path, 'utf8').catch(() => '');
const file = { repo: process.env.LOOP_REPO, path: 'README.md' };
if (prompt.startsWith('Identifie')) console.log(JSON.stringify({ files: [file] }));
else if (prompt.startsWith('Propose')) console.log(JSON.stringify({ summary: 'Correction du README', changes: [{ ...file, content: '# Essai ' + Math.random() + '\\n' }] }));
else if (prompt.startsWith('Tu relis')) {
  // Holds the review of a correction, never the first one.
  while (prompt.includes('Corrige la proposition existante') && await read(process.env.LOOP_HOLD) === 'hold') await new Promise(done => setTimeout(done, 20));
  const ready = await read(process.env.LOOP_VERDICT) === 'ready';
  console.log(JSON.stringify({ verdict: ready ? 'ready' : 'changes', comment: ready ? 'Correct.' : 'Il reste un problème.', suggestions: [], comments: [] }));
} else console.log('{}');
`, { mode: 0o700 });
  Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: join(tmp, 'data'), LOCAL_AI_TEAM_PROJECTS_DIR: join(tmp, 'projects'),
    LOOP_VERDICT: verdict, LOOP_HOLD: hold, PATH: bin + delimiter + process.env.PATH });

  const { server } = await import('../server.mjs');
  const request = (url, payload) => new Promise(done => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url,
      headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' } });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, JSON.parse(body)]); } });
  });
  const state = async () => (await request('/api/state'))[1];
  const act = async (payload, expected = 200) => {
    const [status, body] = await request('/api/action', payload);
    assert.equal(status, expected, JSON.stringify(body));
    return body;
  };
  const until = async (id, predicate) => {
    let task;
    for (let index = 0; index < 2000; index++) {
      task = (await state()).tasks.find(item => item.id === id);
      if (predicate(task)) return task;
      await delay(30);
    }
    assert.fail(JSON.stringify([task.status, task.fixRounds, task.error]));
  };

  const { id: project } = await act({ action: 'project', name: 'Boucles', description: 'Essai.', source: 'new' });
  const repo = (await state()).repos[0].id;
  process.env.LOOP_REPO = repo;
  await act({ action: 'repoTest', project, id: repo, mode: 'local', command: 'true' });
  await act({ action: 'agent', project, name: 'Dev', role: 'Développeur', cli: 'claude' });
  await act({ action: 'agent', project, name: 'Lead', role: 'Tech Lead', cli: 'claude' });
  const [developer, reviewer] = (await state()).agents.map(agent => agent.id);
  const mission = { action: 'task', project, kind: 'code', title: 'Corriger', developer, reviewer, ['repo:' + repo]: 'on' };

  // Automatic by default: the initial pass, then five loops before a person is asked.
  const { id } = await act(mission);
  let task = await until(id, item => item.correctionPause);
  assert.deepEqual([task.status, task.autoFix, task.fixRounds, task.attempt], ['changes', true, 5, 6]);
  assert.deepEqual(task.correctionPause.corrections.map(entry => entry.loop), [1, 2, 3, 4, 5]);
  assert.ok(task.correctionPause.remaining.includes('Il reste un problème.'));
  await act({ action: 'taskPublish', project, id, revision: task.candidate, approved: 'on', text: 'Non.' }, 400);

  // The pause repeats after the next series.
  await act({ action: 'taskContinue', project, id });
  task = await until(id, item => item.attempt === 11 && item.correctionPause);
  assert.equal(task.fixRounds, 5);

  // An approval stops the corrections at once.
  await writeFile(verdict, 'ready');
  await act({ action: 'taskContinue', project, id });
  task = await until(id, item => item.status === 'ready');
  assert.deepEqual([task.fixRounds, task.attempt, task.correctionPause], [1, 12, null]);
  await act({ action: 'taskContinue', project, id }, 400);

  // A mission can be stopped in the middle of a loop, and stays stopped.
  await writeFile(verdict, 'changes');
  await writeFile(hold, 'hold');
  const { id: stopped } = await act(mission);
  await until(stopped, item => item.fixRounds === 1 && item.status === 'reviewing');
  await act({ action: 'cancelDecision', project, kind: 'mission', id: stopped });
  await writeFile(hold, '');
  await delay(500);
  const canceled = (await state()).tasks.find(item => item.id === stopped);
  assert.deepEqual([canceled.status, canceled.fixRounds], ['canceled', 1]);
});
