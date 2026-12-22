import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { openStateStore } from '../../dist/packages/database/storage.js';

const root = new URL('../..', import.meta.url);

// Shared by the fake CLIs: records each call and, at the requested point, hangs until it is killed.
const helpers = `
import fs from 'node:fs/promises';
export const log = entry => fs.appendFile(process.env.FAKE_LOG, entry + '\\n');
export const hang = async point => {
  if (await fs.readFile(process.env.FAKE_HANG, 'utf8').catch(() => '') !== point) return;
  await fs.rm(process.env.FAKE_HANG);
  await fs.writeFile(process.env.FAKE_HANG + '.reached', String(process.pid));
  await new Promise(() => setInterval(() => {}, 1000));
};
`;

const claude = `#!/usr/bin/env node
import fs from 'node:fs/promises';
import { hang, log } from './helpers.js';
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const repo = JSON.parse(await fs.readFile(process.env.FAKE_GITHUB, 'utf8')).repo;
const file = { repo, path: 'README.md' };
if (prompt.startsWith('Identifie')) console.log(JSON.stringify({ files: [file] }));
else if (prompt.startsWith('Propose')) {
  await log('develop');
  await hang('develop');
  const content = prompt.includes('Corrige la proposition existante') ? '# Updated\\nCorrigé.\\n' : '# Updated\\n';
  console.log(JSON.stringify({ summary: 'Mise à jour du README', changes: [{ ...file, content }] }));
} else if (prompt.startsWith('Tu relis')) {
  await log('review');
  await hang('review');
  const reviews = (await fs.readFile(process.env.FAKE_LOG, 'utf8')).split('\\n').filter(line => line === 'review').length;
  const changes = process.env.FAKE_FIRST_VERDICT === 'changes' && reviews === 1;
  console.log(JSON.stringify({ verdict: changes ? 'changes' : 'ready', comment: changes ? 'À corriger.' : 'Correct.', suggestions: [], comments: [] }));
} else console.log('OK');
`;

const docker = `#!/usr/bin/env node
import { hang, log } from './helpers.js';
if (process.argv[2] === 'run') {
  await log('test');
  await hang('test');
  console.log('tests ok');
}
`;

const gh = `#!/usr/bin/env node
import fs from 'node:fs/promises';
import { hang } from './helpers.js';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const endpoint = process.argv.at(-1);
const state = JSON.parse(await fs.readFile(process.env.FAKE_GITHUB, 'utf8'));
const save = () => fs.writeFile(process.env.FAKE_GITHUB, JSON.stringify(state));
const pushes = (await fs.readFile(process.env.FAKE_PUSHES, 'utf8').catch(() => '')).trim().split('\\n').filter(Boolean);
const head = pushes.at(-1)?.split(' ').at(-1).split(':')[0];
const url = 'https://github.com/acme/web/pull/12';
const issue = { number: 19, title: 'Issue 19', state: 'open', body: 'Modifier le README', labels: [{ name: 'ai-team-ready' }] };
const post = async (list, point) => {
  state[list].push(JSON.parse(input));
  await save();
  await hang(point);
  console.log(JSON.stringify({ html_url: url }));
};
if (endpoint === 'repos/acme/web') { console.log('{"default_branch":"main"}'); }
else if (endpoint.startsWith('repos/acme/web/issues?')) console.log(JSON.stringify([[issue]]));
else if (endpoint.endsWith('/issues/19')) console.log(JSON.stringify(issue));
else if (endpoint.endsWith('/branches/main')) { await hang('prepare'); console.log(JSON.stringify({ commit: { sha: process.env.FAKE_BASE } })); }
else if (endpoint.includes('/pulls?')) console.log(JSON.stringify(state.pulls.length ? [{ html_url: url, head: { sha: head } }] : []));
else if (endpoint.endsWith('/pulls') && input) await post('pulls', 'pullSent');
else if (endpoint.endsWith('/issues/12/comments')) {
  if (input) await post('comments', 'commentSent');
  else console.log(JSON.stringify([state.comments]));
} else if (endpoint.endsWith('/pulls/12/reviews')) {
  if (input) await post('reviews', 'reviewSent');
  else console.log(JSON.stringify([state.reviews]));
} else if (endpoint.endsWith('/pulls/12')) {
  console.log(JSON.stringify({ state: 'open', head: { sha: head, repo: { full_name: 'acme/web' } }, base: { ref: 'main' }, draft: !state.ready, node_id: 'PR_12' }));
} else if (endpoint === 'graphql') {
  state.ready = true;
  await save();
  console.log('{"data":{}}');
} else process.exitCode = 1;
`;

const git = `#!/bin/sh
case " $* " in
  *" https://github.com/acme/web.git +refs/"*)
    for ref do previous=$last; last=$ref; done
    exec "$FAKE_REAL_GIT" -C "$2" fetch --no-tags --quiet "$FAKE_WEB" "$previous" "$last"
    ;;
  *" fetch --quiet --no-tags origin "*)
    for ref do :; done
    exec "$FAKE_REAL_GIT" -C "$2" -c "$4" fetch --quiet --no-tags "$FAKE_WEB" "$ref"
    ;;
esac
for arg do
  if [ "$arg" = push ]; then
    printf '%s\\n' "$*" >> "$FAKE_PUSHES"
    exit 0
  fi
done
exec "$FAKE_REAL_GIT" "$@"
`;

const freePort = () => new Promise((done, reject) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = /** @type {import('node:net').AddressInfo} */ (probe.address());
    probe.close(() => done(port));
  });
  probe.once('error', error => ['EPERM', 'EACCES'].includes(error.code) ? done(null) : reject(error));
});

async function until(read, label) {
  for (let index = 0; index < 600; index++) {
    const value = await read().catch(() => null);
    if (value) return value;
    await delay(50);
  }
  assert.fail('En attente : ' + label);
}

// Runs one mission, kills the service at `point`, restarts it and returns what was done in total.
async function interrupt(t, point, firstVerdict = 'ready') {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-resume-'));
  const bin = join(tmp, 'bin');
  const web = join(tmp, 'web');
  const data = join(tmp, 'data');
  await Promise.all([mkdir(bin), mkdir(web)]);
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const run = (...args) => execFileSync(realGit, ['-C', web, '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', ...args], { encoding: 'utf8' }).trim();
  run('init', '-qb', 'main');
  await writeFile(join(web, 'README.md'), '# Original\n');
  run('add', '.');
  run('commit', '-qm', 'Base');
  run('remote', 'add', 'origin', 'https://github.com/acme/web.git');
  const availablePort = await freePort();
  const port = availablePort ?? 4317;
  const env = { ...process.env, PORT: String(port), LOCAL_AI_TEAM_DATA_DIR: data, PATH: bin + delimiter + process.env.PATH,
    FAKE_REAL_GIT: realGit, FAKE_WEB: web, FAKE_BASE: run('rev-parse', 'HEAD'), FAKE_GITHUB: join(tmp, 'github.json'),
    FAKE_PUSHES: join(tmp, 'pushes.log'), FAKE_LOG: join(tmp, 'calls.log'), FAKE_HANG: join(tmp, 'hang'), FAKE_FIRST_VERDICT: firstVerdict };
  const github = { pulls: [], reviews: [], comments: [], ready: false, repo: '' };
  await writeFile(env.FAKE_GITHUB, JSON.stringify(github));
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(bin, 'helpers.js'), helpers);
  for (const [name, source] of Object.entries({ claude, docker, gh, git })) await writeFile(join(bin, name), source, { mode: 0o700 });

  let server;
  let hung;
  const stop = async () => {
    if (!server || server.exitCode !== null || server.signalCode) return;
    const closed = new Promise(done => server.once('exit', done));
    try { process.kill(-server.pid, 'SIGKILL'); } catch {}
    await closed;
  };
  t.after(async () => {
    await stop();
    if (hung) try { process.kill(hung, 'SIGKILL'); } catch {}
    await rm(tmp, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + port;
  // Keep the HTTP integration on hosts that can bind loopback. Otherwise drive
  // the same Nest controllers in the child over IPC, including after SIGKILL.
  const request = async (url, options = {}) => {
    if (availablePort) return fetch(base + url, options);
    const result = await new Promise((resolve, reject) => {
      const exited = () => reject(new Error('Serveur de test arrêté.'));
      server.once('exit', exited);
      server.once('message', response => {
        server.off('exit', exited);
        resolve(response);
      });
      server.send({ url, method: options.method || 'GET', payload: options.body,
        headers: { host: '127.0.0.1:' + port, ...options.headers } });
    });
    return new Response(result.body, { status: result.statusCode });
  };
  const state = async () => (await request('/api/state')).json();
  const start = async () => {
    server = spawn(process.execPath, [availablePort ? 'dist/apps/worker/server.js' : 'tests/support/resume-child.mjs'], {
      cwd: root, env, detached: true, stdio: availablePort ? 'ignore' : ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    await until(state, 'service démarré');
  };
  await start();
  const act = async fields => {
    const response = await request('/api/action', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(fields) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const { id: project } = await act({ action: 'project', name: 'Web' });
  await act({ project, action: 'repo', name: 'acme/web', path: web });
  const repo = (await state()).repos[0].id;
  await writeFile(env.FAKE_GITHUB, JSON.stringify({ ...github, repo }));
  await act({ project, action: 'repoTest', id: repo, mode: 'container', image: 'node:22', command: 'npm test' });
  await act({ project, action: 'agent', name: 'Dev', role: 'Développeur', cli: 'claude' });
  await act({ project, action: 'agent', name: 'Lead', role: 'Tech Lead', cli: 'claude' });
  const [developer, reviewer] = (await state()).agents.map(agent => agent.id);
  await act({ project, action: 'autonomy', mode: 'draft', label: 'ai-team-ready', developer, reviewer, ['repo:' + repo]: 'on', ['branch:' + repo]: 'main' });
  await writeFile(env.FAKE_HANG, point);
  await act({ project, action: 'autonomyNow' });

  hung = Number(await until(() => readFile(env.FAKE_HANG + '.reached', 'utf8'), 'interruption ' + point));
  await stop();
  try { process.kill(hung, 'SIGKILL'); } catch {}
  const store = openStateStore(data);
  const interrupted = store.load().tasks[0];
  store.close();

  await start();
  const reviews = firstVerdict === 'changes' ? 2 : 1;
  const task = await until(async () => {
    const current = (await state()).tasks[0];
    if (current.status === 'failed') return current;
    const remote = JSON.parse(await readFile(env.FAKE_GITHUB, 'utf8'));
    return current.status === 'ready' && !current.step && current.automatic.stage === 'draft' && remote.reviews.length === reviews && current;
  }, 'reprise après ' + point);
  assert.deepEqual([task.status, task.error], ['ready', null]);
  const remote = JSON.parse(await readFile(env.FAKE_GITHUB, 'utf8'));
  const calls = (await readFile(env.FAKE_LOG, 'utf8')).trim().split('\n');
  const count = name => calls.filter(line => line === name).length;
  return { step: interrupted.step, pulls: remote.pulls.length, reviews: remote.reviews.length, comments: remote.comments.length,
    pushes: (await readFile(env.FAKE_PUSHES, 'utf8')).trim().split('\n').length,
    developed: count('develop'), tested: count('test'), reviewed: count('review') };
}

// One pull request, one push and one review whatever the interruption point.
const once = { pulls: 1, reviews: 1, comments: 0, pushes: 1, developed: 1, tested: 1, reviewed: 1 };
for (const [label, point, expected] of [
  ['preparing', 'prepare', { step: 'prepare' }],
  ['developing', 'develop', { step: 'develop', developed: 2 }],
  ['testing', 'test', { step: 'test', tested: 2 }],
  ['reviewing', 'review', { step: 'review', reviewed: 2 }],
  ['recording the opened pull request', 'pullSent', { step: 'review' }],
  ['publishing the review', 'reviewSent', { step: 'publish' }],
]) {
  test('a mission interrupted while ' + label + ' resumes without publishing twice', async t => {
    assert.deepEqual(await interrupt(t, point), { ...once, ...expected });
  });
}

test('a correction interrupted after answering on the pull request does not answer twice', async t => {
  assert.deepEqual(await interrupt(t, 'commentSent', 'changes'),
    { step: 'review', pulls: 1, reviews: 2, comments: 1, pushes: 2, developed: 2, tested: 2, reviewed: 2 });
});
