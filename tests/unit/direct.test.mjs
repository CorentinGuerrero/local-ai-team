import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { live } from '../support/live.mjs';
import { classifyRequest } from '../../dist/apps/worker/src/actions/ask.js';
import { singleSession } from '../../dist/packages/development/development.js';

test('« Développer directement » skips the plan, and still reads an issue number', () => {
  const direct = text => classifyRequest(text, { intent: 'direct' });
  assert.deepEqual(direct('Pourquoi ne pas ajouter un cache ?'), { kind: 'direct' });
  assert.deepEqual(direct('#31 en priorité'), { kind: 'issue', number: '31', origin: '' });
  assert.deepEqual(direct('Reprends l’idée de la PR 12'), { kind: 'direct' });
  assert.deepEqual(direct('Comme https://github.com/acme/web/pull/42'), { kind: 'direct' });
});

test('a direct mission uses one native session, unless the agent was set otherwise', () => {
  const mode = (cli, developmentMode, task = { singleSession: true }) => singleSession(task, { cli, developmentMode }).developmentMode;
  assert.equal(mode('claude', 'auto'), 'workspace');
  assert.equal(mode('codex', undefined), 'workspace');
  assert.equal(mode('claude', 'agentic'), 'agentic');
  assert.equal(mode('ollama', 'auto'), 'auto');
  assert.equal(mode('claude', 'auto', {}), 'auto');
  // Tests set to run on the machine are skipped after a native Claude Code session: it works step by step to keep them.
  const withTests = (cli, test) => singleSession({ singleSession: true }, { cli, developmentMode: 'auto' }, [{ test }]).developmentMode;
  assert.equal(withTests('claude', { mode: 'local' }), 'auto');
  assert.equal(withTests('claude', { mode: 'container' }), 'workspace');
  assert.equal(withTests('codex', { mode: 'local' }), 'workspace');
});

test('one agent develops, tests decide, and a review can still be asked for', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lat-direct-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'), web = join(dir, 'web');
  await Promise.all([mkdir(bin), mkdir(web)]);
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const fs = await import('node:fs');
fs.appendFileSync(new URL('calls', import.meta.url), JSON.stringify({ prompt, native: process.argv.includes('Read,Edit,Write,Glob,Grep') }) + '\\n');
if (prompt.startsWith('Tu relis')) console.log(JSON.stringify({ verdict: 'ready', comment: 'Relu.', comments: [], suggestions: [], blockers: [], lessons: [] }));
else {
  fs.writeFileSync('README.md', fs.readFileSync('README.md', 'utf8') + 'ligne\\n');
  console.log(JSON.stringify({ summary: 'README complété', lessons: [] }));
}
`, { mode: 0o700 });
  // The first test run fails, the next ones pass.
  await writeFile(join(bin, 'docker'), `#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs';
if (process.argv[2] !== 'run') process.exit(0);
const failed = new URL('failed', import.meta.url);
if (existsSync(failed)) process.exit(0);
writeFileSync(failed, '');
console.error('not ok 1 - la ligne manque');
process.exit(1);
`, { mode: 0o700 });
  const git = (...args) => execFileSync('git', ['-C', web, ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  await writeFile(join(web, 'README.md'), '# Original\n');
  git('add', 'README.md');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
  const { origin, get } = await live(t, { PATH: bin + delimiter + process.env.PATH, LOCAL_AI_TEAM_NOTIFY: 'off', LOCAL_AI_TEAM_CONTAINER_ENGINE: 'docker' });
  const post = async (action, fields = {}) => {
    const response = await fetch(origin + '/api/action', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
    return { status: response.status, body: await response.json() };
  };
  const act = async (action, fields) => {
    const { status, body } = await post(action, fields);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  const state = async () => (await get('/api/state')).json();
  const calls = async () => (await readFile(join(bin, 'calls'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const settled = async id => {
    for (let tries = 0; tries < 800; tries++) {
      const task = (await state()).tasks.find(item => item.id === id);
      if (['ready', 'failed'].includes(task.status) || task.correctionPause) return task;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Mission inachevée');
  };
  const { id: project } = await act('project', { name: 'Direct' });
  await act('repo', { project, name: 'web', path: web });
  await act('agent', { project, name: 'Alex', role: 'Développeur', cli: 'claude', model: 'sonnet', developmentMode: 'auto' });
  const initial = await state();
  const repo = initial.repos.find(item => item.project === project).id;
  await act('repoTest', { project, id: repo, mode: 'container', image: 'node:22-alpine', command: 'npm test' });
  await act('lessonAdd', { project, text: 'Le README garde son titre.' });

  // One agent is enough, and the failed test comes back to it without any review.
  const { id, kind } = await act('ask', { project, text: 'Compléter README.md', intent: 'direct' });
  assert.equal(kind, 'mission');
  const direct = await settled(id);
  assert.equal(direct.status, 'ready', direct.error);
  assert.equal(direct.correctionRounds, 1);
  assert.equal(direct.review, null);
  assert.ok(!direct.unverified);
  const developed = await calls();
  assert.equal(developed.length, 2);
  assert.ok(developed.every(call => call.native && !call.prompt.startsWith('Tu relis') && call.prompt.includes('Le README garde son titre.')));
  assert.match(developed[1].prompt, /la ligne manque/);
  assert.equal(git('status', '--porcelain'), '', 'le dépôt n’est pas modifié avant la validation');

  // A second agent can review the same revision, without developing it again.
  await act('agent', { project, name: 'Lou', role: 'Tech lead', cli: 'claude', model: 'sonnet', developmentMode: 'auto' });
  const agents = (await state()).agents.filter(agent => agent.project === project);
  const [developer, reviewer] = ['Alex', 'Lou'].map(name => agents.find(agent => agent.name === name).id);
  assert.notEqual((await post('taskReviewDirect', { project, id, reviewer: developer })).status, 200);
  await act('taskReviewDirect', { project, id, reviewer });
  const reviewed = await settled(id);
  assert.equal(reviewed.status, 'ready', reviewed.error);
  assert.equal(reviewed.review.comment, 'Relu.');
  assert.equal(reviewed.direct, undefined);
  assert.equal(reviewed.patches[0].sha, direct.patches[0].sha);
  assert.equal((await calls()).length, 3);
  assert.notEqual((await post('taskReviewDirect', { project, id, reviewer })).status, 200);

  // Without the direct choice, a code mission still needs its reviewer.
  assert.notEqual((await post('task', { project, kind: 'code', title: 'Autre', developer, ['repo:' + repo]: 'on' })).status, 200);
});
