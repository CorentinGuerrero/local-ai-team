import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { live } from '../support/live.mjs';
import { checkDependencies, pyprojectRequirements, readLock, resolveRange } from '../../dist/packages/development/dependencies.js';

const registry = { 'good': ['1.0.0', '1.4.0', '2.0.0'], 'risky': ['1.0.0', '1.0.1', '1.0.2'], '@acme/ui': ['1.0.0'] };
const flaws = { 'risky@1.0.0': ['GHSA-old', 'GHSA-high'], 'risky@1.0.1': ['GHSA-high', 'PYSEC-same', 'GHSA-low'], 'evil@1.0.0': ['MAL-1'] };
const details = { 'GHSA-high': { summary: 'Injection', aliases: ['CVE-1'], database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'risky' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.0.2' }] }] }] },
  'PYSEC-same': { summary: 'Injection', aliases: ['CVE-1'] }, 'GHSA-low': { summary: 'Lenteur', database_specific: { severity: 'LOW' } }, 'GHSA-old': { summary: 'Ancienne' }, 'MAL-1': { summary: 'Vol de données' } };
const asked = [];
const answer = body => new Response(JSON.stringify(body), { status: body === null ? 404 : 200 });
async function fetcher(url, { body } = {}) {
  asked.push(url + (body || ''));
  if (url.startsWith('https://registry.npmjs.org/')) {
    const versions = registry[decodeURIComponent(url.slice('https://registry.npmjs.org/'.length))];
    return answer(versions ? { versions: Object.fromEntries(versions.map(item => [item, {}])), 'dist-tags': { latest: versions.at(-1) } } : null);
  }
  if (url.startsWith('https://pypi.org/')) return answer(/\/pypi\/django(\/5\.0)?\/json$/.test(url) ? { info: { version: '5.0' } } : null);
  if (url.endsWith('/querybatch')) return answer({ results: JSON.parse(body).queries.map(({ package: { name }, version }) => ({ vulns: flaws[name + '@' + version]?.map(id => ({ id })) })) });
  const id = url.split('/').pop();
  return answer(details[id] ? { id, ...details[id] } : null);
}
const json = value => JSON.stringify(value) + '\n';
const lock = packages => json({ lockfileVersion: 3, packages: Object.fromEntries(Object.entries(packages).map(([name, version]) => ['node_modules/' + name,
  { version, resolved: 'https://registry.npmjs.org/' + name + '/-/x.tgz' }])) });

/** A repository with two commits, given as the files of each. */
async function patch(t, before, after) {
  const path = await mkdtemp(join(tmpdir(), 'lat-deps-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', path, '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  const commit = async files => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(dirname(join(path, file)), { recursive: true });
      await writeFile(join(path, file), text);
    }
    git('add', '.');
    git('commit', '-qm', 'x', '--allow-empty');
    return git('rev-parse', 'HEAD');
  };
  const base = await commit(before);
  return { id: 'r', name: 'web', path, base, sha: await commit(after), files: Object.keys(after) };
}
const names = findings => findings.map(item => [item.name, item.kind, item.id].filter(Boolean).join(' ')).sort();

test('simple npm ranges resolve like npm, the others say so', () => {
  const versions = ['0.0.3', '0.0.4', '0.2.0', '0.2.5', '0.3.0', '1.0.0', '1.4.0', '1.4.2', '2.0.0-beta.1', '2.0.0'];
  const range = spec => resolveRange(spec, versions, '1.4.2');
  assert.deepEqual(['^1.0.0', '~1.4.0', '1.x', '1', '^0.2.0', '^0.0.3', '~0.2', '^0', '*', '', '2.0.0-beta.1'].map(range),
    ['1.4.2', '1.4.2', '1.4.2', '1.4.2', '0.2.5', '0.0.3', '0.2.5', '0.3.0', '1.4.2', '1.4.2', '2.0.0-beta.1']);
  assert.deepEqual(['^9.0.0', '1.4.9', '^1.5.0'].map(range), [null, null, null]);
  assert.deepEqual(['>=1 <2', '1 || 2', '^2.0.0-beta.0'].map(range), [undefined, undefined, undefined]);
});

test('a proposal without dependency change asks nobody', async t => {
  asked.length = 0;
  assert.equal(await checkDependencies([await patch(t, { 'package.json': json({ dependencies: { risky: '1.0.1' } }) },
    { 'package.json': json({ dependencies: { risky: '1.0.1' }, scripts: { test: 'node --test' } }), 'a.js': '1\n' })], { fetcher }), null);
  assert.deepEqual(asked, []);
});

test('missing packages and serious flaws are found, an older flaw is not blamed on the update', async t => {
  const first = await patch(t, { 'package.json': json({ name: 'web' }) }, { 'package.json': json({ name: 'web', dependencies: { good: '^1.0.0', invented: '^1.0.0', risky: '~1.0.0' }, devDependencies: { '@acme/ui': '^3.0.0' } }),
    'requirements.txt': 'django==5.0\ninvented-py>=1  # nouveau\n', 'package-lock.json': lock({ good: '1.4.0', risky: '1.0.1', evil: '1.0.0' }) });
  const check = await checkDependencies([first], { fetcher });
  assert.equal(check.state, 'found', check.error);
  assert.deepEqual(names(check.findings), ['@acme/ui version', 'evil vulnerable MAL-1', 'invented missing', 'invented-py missing', 'risky vulnerable GHSA-high']);
  assert.match(check.findings.find(item => item.name === 'risky').detail, /élevée · Injection · corrigée en 1\.0\.2/);
  assert.deepEqual(names(check.notes), ['risky vulnerable GHSA-low']);
  const accepted = check.findings.map(item => item.fingerprint);
  assert.equal((await checkDependencies([first], { fetcher, allowed: () => accepted })).state, 'clean');

  // With another lock file, its version is the one installed, whatever the range would accept.
  const pinned = await patch(t, {}, { 'package.json': json({ dependencies: { risky: '^1.0.0' } }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n  risky@1.0.1:\n    resolution: {}\n" });
  assert.deepEqual(names((await checkDependencies([pinned], { fetcher })).findings), ['risky vulnerable GHSA-high']);

  const update = await patch(t, { 'package.json': json({ dependencies: { risky: '1.0.0' } }) }, { 'package.json': json({ dependencies: { risky: '1.0.1' } }) });
  const updated = await checkDependencies([update], { fetcher });
  assert.equal(updated.state, 'clean', JSON.stringify(updated.findings));
});

test('private packages are never named outside, and what is not read is said', async t => {
  asked.length = 0;
  const change = await patch(t, {}, { '.npmrc': '@acme:registry=https://npm.acme.test/\n', 'pom.xml': '<project/>\n',
    'package.json': json({ dependencies: { '@acme/ui': '^1.0.0', local: 'workspace:*', fork: 'github:a/b', good: '>=1 <2' } }), 'packages/x/package.json': json({ name: 'inside' }),
    'packages/y/package.json': json({ dependencies: { inside: '^1.0.0' } }), 'requirements.txt': '--index-url https://pypi.acme.test/\nsecret-lib==1.0\n' });
  const check = await checkDependencies([change], { fetcher });
  assert.equal(check.state, 'clean', check.error);
  assert.deepEqual(check.unverified.sort(), ['@acme/ui (registre privé)', 'fork (hors du registre npm)', 'good >=1 <2 (version non déterminée)', 'pom.xml', 'secret-lib (index privé)']);
  assert.ok(!/acme|secret-lib|inside|fork/.test(asked.join('\n')));
  asked.length = 0;
  assert.deepEqual((await checkDependencies([change], { fetcher, online: () => false })).unverified, ['web : contrôle désactivé']);
  assert.deepEqual(asked, []);
});

test('lock files of the other tools give their public packages', () => {
  const read = (file, text) => readLock(file, text).map(item => item.name + '@' + item.version + (item.public ? '' : ' privé'));
  assert.deepEqual(read('pnpm-lock.yaml', "lockfileVersion: '9.0'\npackages:\n  '@pnpm/exe@12.0.0':\n    resolution: {}\n---\nlockfileVersion: '9.0'\nimporters:\n  .:\npackages:\n\n  '@a/b@1.2.3':\n    resolution: {}\n  c@2.0.0(d@1.0.0):\n    x: 1\nsnapshots:\n  e@1.0.0: {}\n"),
    ['@pnpm/exe@12.0.0', '@a/b@1.2.3', 'c@2.0.0']);
  assert.deepEqual(read('yarn.lock', '# yarn lockfile v1\n\n"@a/b@^1.0.0", "@a/b@^1.2.0":\n  version "1.2.3"\n  resolved "https://registry.yarnpkg.com/@a/b/-/b-1.2.3.tgz#x"\n\nalias@npm:c@^2.0.0:\n  version "2.0.0"\n  resolved "https://registry.npmjs.org/c/-/c-2.0.0.tgz"\n\nmine@^1.0.0:\n  version "1.0.0"\n  resolved "https://npm.acme.test/mine.tgz"\n'),
    ['@a/b@1.2.3', 'c@2.0.0', 'mine@1.0.0 privé']);
  assert.deepEqual(read('yarn.lock', '__metadata:\n  version: 8\n\n"@a/b@npm:^1.0.0":\n  version: 1.2.3\n  resolution: "@a/b@npm:1.2.3"\n\n"web@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "web@workspace:."\n'), ['@a/b@1.2.3']);
  assert.deepEqual(read('go.mod', 'module github.com/acme/web\n\ngo 1.24\n\nrequire github.com/x/y/v2 v2.1.0\n\nrequire (\n\tgolang.org/x/net v0.30.0 // indirect\n\tgithub.com/acme/core v1.0.0\n)\n'),
    ['github.com/x/y/v2@2.1.0', 'golang.org/x/net@0.30.0', 'github.com/acme/core@1.0.0 privé']);
  assert.deepEqual(read('Cargo.lock', '[[package]]\nname = "web"\nversion = "0.1.0"\n\n[[package]]\nname = "serde"\nversion = "1.0.1"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n'), ['serde@1.0.1']);
  assert.deepEqual(read('uv.lock', '[[package]]\nname = "web"\nversion = "0.1.0"\nsource = { virtual = "." }\n\n[[package]]\nname = "django"\nversion = "5.0"\nsource = { registry = "https://pypi.org/simple" }\n'), ['django@5.0']);
  assert.equal(readLock('yarn.lock', '').length, 0);
  assert.equal(readLock('uv.lock', 'illisible'), null);
  assert.equal(readLock('pnpm-lock.yaml', '<<<<<<< HEAD'), null);
  assert.equal(pyprojectRequirements('[project]\nname = "web"\ndependencies = [\n  "django>=5",  # web\n  "rich"\n]\n[tool.ruff]\nselect = ["E"]\n[tool.poetry.dependencies]\npython = "^3.12"\nhttpx = "0.27"\nlocal = { path = "../x" }\n'),
    'django>=5\nrich\nhttpx==0.27\nlocal @ autre');
});

test('a service that fails never counts as clean', async t => {
  const change = await patch(t, {}, { 'package.json': json({ dependencies: { good: '^1.0.0' } }) });
  const broken = part => async (url, options) => url.includes(part) ? new Response('panne', { status: 503 }) : fetcher(url, options);
  for (const part of ['registry.npmjs.org', 'querybatch']) assert.equal((await checkDependencies([change], { fetcher: broken(part) })).state, 'failed');
  assert.equal((await checkDependencies([change], { fetcher: async url => url.endsWith('/querybatch') ? answer({ results: [] }) : fetcher(url) })).state, 'failed');
});

test('an invented package goes back to the developer before its installation, tests and review', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lat-deps-live-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'), web = join(dir, 'web');
  await Promise.all([mkdir(bin), mkdir(web)]);
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  // The public services, replaced in every process of the service.
  await writeFile(join(dir, 'services.mjs'), `const real = globalThis.fetch;
const reply = body => new Response(JSON.stringify(body), { status: body ? 200 : 404 });
globalThis.fetch = async (url, options) => String(url).startsWith('https://registry.npmjs.org/')
  ? reply(String(url).endsWith('/good') ? { versions: { '1.0.0': {} }, 'dist-tags': { latest: '1.0.0' } } : null)
  : String(url).endsWith('/querybatch') ? reply({ results: JSON.parse(options.body).queries.map(() => ({})) }) : real(url, options);
`);
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const fs = await import('node:fs');
const review = prompt.startsWith('Tu relis');
fs.appendFileSync(new URL('calls', import.meta.url), (review ? 'review' : 'develop') + '\\n');
if (review) console.log(JSON.stringify({ verdict: 'ready', comment: 'Relu.', comments: [], suggestions: [], blockers: [], lessons: [] }));
else {
  const name = prompt.includes('pas sur npm') && !prompt.includes('garder') ? 'good' : 'invented';
  fs.writeFileSync('package.json', JSON.stringify({ dependencies: { [name]: '^1.0.0' } }) + '\\n');
  console.log(JSON.stringify({ summary: 'Fait', lessons: [] }));
}
`, { mode: 0o700 });
  await writeFile(join(bin, 'docker'), '#!/bin/sh\n[ "$1" = run ] && echo test >> "$(dirname "$0")/calls"\nexit 0\n', { mode: 0o700 });
  const git = (...args) => execFileSync('git', ['-C', web, ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  await writeFile(join(web, 'package.json'), '{}\n');
  git('add', '.');
  git('-c', 'user.name=F', '-c', 'user.email=f@example.invalid', 'commit', '-qm', 'Initial');
  const { origin, get } = await live(t, { PATH: bin + delimiter + process.env.PATH, LOCAL_AI_TEAM_NOTIFY: 'off', LOCAL_AI_TEAM_CONTAINER_ENGINE: 'docker',
    NODE_OPTIONS: '--import=' + pathToFileURL(join(dir, 'services.mjs')).href });
  const post = async (action, fields = {}, expected = 200) => {
    const response = await fetch(origin + '/api/action', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
    const body = await response.json();
    if (expected) assert.equal(response.status, expected, JSON.stringify(body));
    return { status: response.status, body };
  };
  const state = async () => (await get('/api/state')).json();
  const calls = async () => (await readFile(join(bin, 'calls'), 'utf8')).trim().split('\n');
  const settled = async title => {
    for (let tries = 0; tries < 800; tries++) {
      const task = (await state()).tasks.find(item => item.title === title);
      if (['ready', 'failed'].includes(task.status) || (task.status === 'changes' && !task.autoFix)) return task;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Mission inachevée');
  };
  const { id: project } = (await post('project', { name: 'Web' })).body;
  await post('repo', { project, name: 'web', path: web });
  for (const [name, role] of [['Alex', 'Développeur'], ['Lou', 'Tech lead']]) await post('agent', { project, name, role, cli: 'claude', model: 'sonnet', developmentMode: 'workspace' });
  const initial = await state();
  const repo = initial.repos.find(item => item.project === project).id;
  const [developer, reviewer] = ['Alex', 'Lou'].map(name => initial.agents.find(agent => agent.project === project && agent.name === name).id);
  const tests = { project, id: repo, mode: 'container', image: 'node:22-alpine', command: 'npm test' };
  await post('repoTest', tests);
  const fields = { project, kind: 'code', developer, reviewer, ['repo:' + repo]: 'on' };

  await post('task', { ...fields, title: 'Ajouter un paquet', autoFix: 'on' });
  const fixed = await settled('Ajouter un paquet');
  assert.equal(fixed.status, 'ready', fixed.error);
  assert.deepEqual([fixed.dependencyCheck.state, fixed.dependencyCheck.checked], ['clean', 1]);
  assert.deepEqual(await calls(), ['develop', 'develop', 'test', 'review']);

  // A person who knows the package accepts it: the held tests run, then the review.
  await post('task', { ...fields, title: 'À garder', autoFix: 'off' });
  const waiting = await settled('À garder');
  assert.equal(waiting.status, 'changes');
  assert.deepEqual((await calls()).slice(4), ['develop']);
  assert.notEqual((await post('taskAllowDependencies', { project, id: waiting.id, check: 'autre' }, 0)).status, 200);
  await post('taskAllowDependencies', { project, id: waiting.id, check: waiting.dependencyCheck.date });
  const accepted = await settled('À garder');
  assert.equal(accepted.status, 'ready', accepted.error);
  assert.equal(accepted.patches[0].sha, waiting.patches[0].sha);
  assert.deepEqual((await calls()).slice(5), ['test', 'review']);

  // The setting survives a save that does not mention it.
  await post('repoTest', { ...tests, dependencyCheck: 'off' });
  await post('repoTest', tests);
  assert.equal((await state()).repos.find(item => item.id === repo).dependencyCheck, 'off');
});
