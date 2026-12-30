import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { live } from '../support/live.mjs';
import { openStateStore } from '../../dist/packages/database/storage.js';
import { prepareRevision } from '../../dist/packages/development/git.js';
import { addedLines, checkSecrets, findSecrets } from '../../dist/packages/development/secrets.js';

// Assembled here, so that no scanner takes this file for a leak.
const letters = 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zA7bC9';
const token = 'ghp' + '_' + letters.slice(0, 36);
const kinds = (text, path = 'src/app.js') => findSecrets(text.split('\n').map((line, index) => ({ path, line: index + 1, text: line }))).map(item => item.kind);

async function repository(dir) {
  const path = join(dir, 'web');
  await mkdir(path, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  await writeFile(join(path, 'README.md'), '# Original\n');
  await writeFile(join(path, 'app.js'), 'export const start = 1;\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
  return { path, git, sha: git('rev-parse', 'HEAD').trim() };
}
const revision = ({ path, sha }, content, directory) => prepareRevision({ title: 'Essai' }, {
  bases: [{ id: 'r', name: 'web', path, sha, branch: 'main', origin: '', files: new Map() }], changes: [{ repo: 'r', path: 'app.js', content }] }, directory);

test('known keys are found, ordinary code and examples are not', () => {
  assert.deepEqual(kinds('const t = "' + token + '";'), ['Jeton GitHub']);
  assert.deepEqual(kinds('AWS_KEY=' + 'AKIA' + 'Q3EGR7TZ5WXN2LMP'), ['Clé d’accès AWS']);
  assert.deepEqual(kinds('url: postgres://app:' + 'S3cr3tValue' + '@db.internal/app'), ['Mot de passe dans une adresse']);
  assert.deepEqual(kinds('-----BEGIN ' + 'PRIVATE KEY-----\n' + letters.repeat(2)), ['Clé privée']);
  assert.deepEqual(kinds('const dbPassword = "' + letters.slice(0, 20) + '";'), ['Valeur secrète écrite en dur']);
  // A known format is reported in tests and documentation too, a plain password only in the code.
  assert.deepEqual(kinds('t = "' + token + '"', 'tests/a.test.js'), ['Jeton GitHub']);
  assert.deepEqual(kinds('password: "' + letters.slice(0, 20) + '"', 'tests/a.test.js'), []);
  for (const text of ['const token = process.env.API_TOKEN;', 'password: "change-me-please-123"', 'apiKey = "${API_KEY_FROM_ENV_1}"',
    'AKIA' + 'IOSFODNN7EXAMPLE', 'if (text.includes("-----BEGIN ' + 'PRIVATE KEY-----")) return;', 'https://user:password@localhost/a',
    'const token = "https://oauth2.googleapis.com/token";', 'tokenKey: "session-token-storage-v2"', 'tokenLabel: "Jeton d’accès à renseigner"', '"integrity": "sha512-' + letters + '"']) assert.deepEqual(kinds(text), [], text);
});

test('added lines keep their file and number, even when they look like a header', () => {
  const diff = ['diff --git a/a.md b/a.md', '--- a/a.md', '+++ b/a.md', '@@ -2 +2,2 @@', '-old', '+++ b/autre', '+suite', '@@ -9,0 +11 @@', '+fin', ''].join('\n');
  assert.deepEqual(addedLines(diff), [{ path: 'a.md', line: 2, text: '++ b/autre' }, { path: 'a.md', line: 3, text: 'suite' }, { path: 'a.md', line: 11, text: 'fin' }]);
  assert.throws(() => addedLines('+++ b/a.md\n@@ -0,0 +1,3 @@\n+une'), /incomplet/);
});

test('a search that cannot read the proposal never counts as clean', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lat-secrets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repo = await repository(dir);
  const [patch] = await revision(repo, 'export const token = "' + token + '";\n', join(dir, 'revisions'));
  const check = await checkSecrets([patch]);
  assert.equal(check.state, 'found');
  assert.deepEqual([check.findings[0].repo, check.findings[0].path, check.findings[0].line], ['r', 'app.js', 1]);
  assert.ok(!JSON.stringify(check).includes(token), 'la valeur n’est jamais conservée');
  assert.equal((await checkSecrets([patch], () => [check.findings[0].fingerprint])).state, 'clean');
  assert.equal((await checkSecrets([{ ...patch, path: join(dir, 'absent') }])).state, 'failed');
  assert.equal((await checkSecrets([{ ...patch, base: patch.sha }])).state, 'failed');
});

test('a secret goes back to the developer before any review, and only a person can accept it', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lat-secrets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  // The developer writes the token, then removes it once told; « garder » makes it write it every time.
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const fs = await import('node:fs');
const review = prompt.startsWith('Tu relis');
fs.appendFileSync(new URL('calls', import.meta.url), JSON.stringify({ prompt, review }) + '\\n');
if (review) console.log(JSON.stringify({ verdict: 'ready', comment: 'Relu.', comments: [], suggestions: [], blockers: [], lessons: [] }));
else {
  const told = prompt.includes('Jeton GitHub') && !prompt.includes('garder');
  fs.writeFileSync('app.js', told ? 'export const token = process.env.TOKEN;\\n' : 'export const token = "${token}";\\n');
  console.log(JSON.stringify({ summary: 'Fait', lessons: [] }));
}
`, { mode: 0o700 });
  await writeFile(join(bin, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const repo = await repository(dir);
  // A mission approved before this search existed: it is searched when a person publishes it.
  const seed = async data => {
    const [patch] = await revision(repo, 'export const old = "' + token + '";\n', join(data, 'revisions'));
    const store = openStateStore(data);
    store.save({ projects: [{ id: 'p', name: 'Web' }], repos: [{ id: 'r', project: 'p', name: 'web', path: repo.path, test: { mode: 'container', image: 'node:22-alpine', command: 'npm test' } }],
      agents: [{ id: 'dev', project: 'p', name: 'Dev', cli: 'claude', developmentMode: 'workspace' }, { id: 'lead', project: 'p', name: 'Lead', cli: 'claude' }],
      schedules: [], runs: [], inbox: [], journal: [], lessons: [],
      tasks: [{ id: 'old', project: 'p', kind: 'code', title: 'Ancienne', developer: 'dev', reviewer: 'lead', repos: ['r'], status: 'ready', candidate: 'c1', patches: [patch],
        tests: [{ repo: 'web', sha: patch.sha, state: 'passed' }], review: { verdict: 'ready', comment: 'Bien.' }, attempt: 1, events: [], date: new Date().toISOString(), order: 1 }] });
    store.close();
  };
  const { origin, get } = await live(t, { PATH: bin + delimiter + process.env.PATH, LOCAL_AI_TEAM_NOTIFY: 'off', LOCAL_AI_TEAM_CONTAINER_ENGINE: 'docker' }, seed);
  const post = async (action, fields = {}) => {
    const response = await fetch(origin + '/api/action', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, project: 'p', ...fields }) });
    return { status: response.status, body: await response.json() };
  };
  const state = async () => (await get('/api/state')).json();
  const find = async id => (await state()).tasks.find(item => item.id === id);
  const calls = async () => (await readFile(join(bin, 'calls'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const settled = async id => {
    for (let tries = 0; tries < 800; tries++) {
      const task = await find(id);
      if (['ready', 'failed'].includes(task.status) || (task.status === 'changes' && (task.correctionPause || !task.autoFix))) return task;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Mission inachevée');
  };

  const refused = await post('taskPublish', { id: 'old', approved: 'on', revision: 'c1', text: 'Publier' });
  assert.notEqual(refused.status, 200);
  assert.match(refused.body.error, /Rien n’a été publié/);
  assert.equal(repo.git('rev-parse', 'HEAD').trim(), repo.sha);
  assert.equal((await find('old')).status, 'changes');

  // The developer is told where the value is, corrects it, and the tech lead only reads the clean version.
  const fields = { kind: 'code', developer: 'dev', reviewer: 'lead', 'repo:r': 'on' };
  const first = await post('task', { ...fields, title: 'Lire le jeton', autoFix: 'on' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const id = first.body.id ?? (await state()).tasks[0].id;
  const fixed = await settled(id);
  assert.equal(fixed.status, 'ready', fixed.error);
  assert.equal(fixed.secretCheck.state, 'clean');
  assert.equal(fixed.review.comment, 'Relu.');
  const made = await calls();
  assert.deepEqual(made.map(call => call.review), [false, false, true]);
  assert.match(made[1].prompt, /app\.js:1 · Jeton GitHub/);

  // Without automatic corrections it waits, then a person accepts the value: no new development.
  await post('task', { ...fields, title: 'À garder', autoFix: 'off' });
  const kept = (await state()).tasks.find(item => item.title === 'À garder').id;
  const waiting = await settled(kept);
  assert.equal(waiting.status, 'changes');
  assert.equal(waiting.review, null);
  assert.equal((await calls()).length, 4);
  assert.notEqual((await post('taskAllowSecrets', { id: kept, check: 'autre' })).status, 200);
  const accepted = await post('taskAllowSecrets', { id: kept, check: waiting.secretCheck.date });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const ready = await settled(kept);
  assert.equal(ready.status, 'ready', ready.error);
  assert.equal(ready.patches[0].sha, waiting.patches[0].sha);
  assert.deepEqual((await calls()).slice(4).map(call => call.review), [true]);
  assert.ok((await state()).journal.some(entry => entry.kind === 'decision' && entry.title.startsWith('Valeurs signalées')));
});
