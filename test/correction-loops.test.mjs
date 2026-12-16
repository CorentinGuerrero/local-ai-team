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

import { autoFixEnabled, LOOPS_PER_SERIES, loopLabel, nextStep, pauseSummary, recordCorrection } from '../dev/correction-loops.mjs';

test('automatic corrections are on unless explicitly turned off', () => {
  assert.equal(autoFixEnabled({}), true);
  assert.equal(autoFixEnabled(undefined), true);
  assert.equal(autoFixEnabled({ autoFix: 'on' }), true);
  assert.equal(autoFixEnabled({ autoFix: 'off' }), false);
  assert.equal(autoFixEnabled({ autoFix: false }), false);
});

test('the tech lead approval stops the corrections at once', () => {
  assert.equal(nextStep({ status: 'ready', autoFix: true, loops: 0 }), 'stop');
  assert.equal(nextStep({ status: 'ready', autoFix: true, loops: 4 }), 'stop');
});

test('an approval stops the corrections even with a series that has loops left or a pause due', () => {
  for (const loops of [0, 3, 5, 6]) assert.equal(nextStep({ status: 'ready', autoFix: true, retryTests: false, loops }), 'stop');
});

test('corrections continue until the fifth loop, then pause', () => {
  assert.equal(LOOPS_PER_SERIES, 5);
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 0 }), 'correct');
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 4 }), 'correct');
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 5 }), 'pause');
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 12 }), 'pause');
});

test('no automatic loop when disabled or when tests are blocked by the environment', () => {
  assert.equal(nextStep({ status: 'changes', autoFix: false, loops: 0 }), 'stop');
  assert.equal(nextStep({ status: 'changes', autoFix: true, retryTests: true, loops: 0 }), 'stop');
});

test('the progress label shows the loop in progress and is capped', () => {
  assert.equal(loopLabel({ autoFix: true, loops: 3 }), 'Boucle 3/5');
  assert.equal(loopLabel({ autoFix: true, loops: 9 }), 'Boucle 5/5');
  assert.equal(loopLabel({ autoFix: true, loops: 0 }), '');
  assert.equal(loopLabel({ autoFix: false, loops: 3 }), '');
  assert.equal(loopLabel(undefined), '');
});

test('the pause summary lists the corrections and the remaining problems', () => {
  const summary = pauseSummary({ loops: 5, loopSeries: 1 }, { comment: 'Cas vide non géré.', comments: [{ body: 'Ligne 3 : null.' }, {}] });
  assert.equal(summary.loops, 5);
  assert.equal(summary.series, 2);
  assert.match(summary.text, /5 correction\(s\)/);
  assert.match(summary.text, /Cas vide non géré\. Ligne 3 : null\./);
  assert.match(pauseSummary({ loops: 5 }, null).text, /Aucun détail de revue/);
});

test('each correction is recorded once, even when its commit is reviewed again', () => {
  let task = { loops: 1, loopLog: [] };
  for (const [summary, commit] of [['Cas vide géré.', 'a1'], ['Erreur réseau reprise.', 'b2']]) {
    task = { ...task, ...recordCorrection(task, summary, commit) };
    task.loops += 1;
  }
  assert.deepEqual(task.loopLog, ['Cas vide géré.', 'Erreur réseau reprise.']);
  // New review of the paused commit: same commit, same summary, nothing added.
  const again = recordCorrection(task, 'Erreur réseau reprise.', 'b2');
  assert.deepEqual(again.loopLog, ['Cas vide géré.', 'Erreur réseau reprise.']);
  assert.equal(again.loopLogged, 'b2');
  assert.equal(pauseSummary({ ...task, ...again, loops: 2 }, null).done.length, 2);
});

test('nothing is recorded without a loop, a summary, or on an empty task', () => {
  assert.deepEqual(recordCorrection({ loops: 0, loopLog: [] }, 'Résumé', 'a1').loopLog, []);
  assert.deepEqual(recordCorrection({ loops: 1 }, '', 'a1').loopLog, []);
  assert.deepEqual(recordCorrection(undefined, 'Résumé', 'a1').loopLog, []);
  assert.equal(recordCorrection({ loops: 1 }, 'x'.repeat(500), 'a1').loopLog[0].length, 300);
});

test('the pause summary gives back the work of each correction of the series', () => {
  const summary = pauseSummary({ loops: 2, loopLog: ['Cas vide géré.', '  ', 'Erreur réseau reprise.', null] }, { comment: 'Reste le null.' });
  assert.deepEqual(summary.done, ['Cas vide géré.', 'Erreur réseau reprise.']);
  assert.match(summary.text, /Corrections : 1\. Cas vide géré\. 2\. Erreur réseau reprise\. Problèmes restants : Reste le null\./);
  assert.deepEqual(pauseSummary({ loops: 1 }, null).done, []);
});