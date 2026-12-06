import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createRepository, deliverLocally, linkGithub, repoSlug, stackTests, starterStacks } from '../local-repo.mjs';

const git = (path, ...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();

test('a new repository starts with a first commit on main, from scratch or with a Node.js stack', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-new-repo-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(repoSlug('Mon Projet Été !'), 'mon-projet-ete');

  const { path, origin } = await createRepository({ parent: join(dir, 'projets'), name: 'carnet', description: 'Un carnet de notes.' });
  assert.equal(origin, '');
  assert.equal(git(path, 'symbolic-ref', '--short', 'HEAD'), 'main');
  assert.equal(git(path, 'rev-list', '--count', 'HEAD'), '1');
  assert.equal(git(path, 'status', '--porcelain'), '');
  assert.equal(await readFile(join(path, 'README.md'), 'utf8'), '# carnet\n\nUn carnet de notes.\n');
  assert.deepEqual(git(path, 'ls-files').split('\n'), ['.gitignore', 'README.md']);

  const node = await createRepository({ parent: join(dir, 'projets'), name: 'api', stack: 'node' });
  assert.deepEqual(git(node.path, 'ls-files').split('\n'), ['.gitignore', 'README.md', 'package.json', 'test/projet.test.mjs']);
  assert.equal(JSON.parse(await readFile(join(node.path, 'package.json'), 'utf8')).scripts.test, 'node --test');
  execFileSync('npm', ['test', '--silent'], { cwd: node.path, stdio: 'ignore' });

  // An existing folder is never touched, and an invalid name creates nothing.
  await writeFile(join(path, 'mes-notes.md'), 'à garder');
  await assert.rejects(createRepository({ parent: join(dir, 'projets'), name: 'carnet' }), /existe déjà/);
  assert.equal(await readFile(join(path, 'mes-notes.md'), 'utf8'), 'à garder');
  await assert.rejects(createRepository({ parent: dir, name: '../evasion' }), /Nom de dépôt invalide/);
  await assert.rejects(createRepository({ parent: dir, name: 'pile', stack: 'cobol' }), /Stack de départ inconnue/);
  assert.equal(existsSync(join(dir, 'pile')), false);
});

test('every starter stack commits its files and a first test that passes with its command', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-stacks-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const expected = {
    none: [], node: ['package.json', 'test/projet.test.mjs'], python: ['pyproject.toml', 'mon_api/__init__.py', 'tests/__init__.py', 'tests/test_projet.py'],
    go: ['go.mod', 'main.go', 'main_test.go'], rust: ['Cargo.toml', 'src/lib.rs'],
    java: ['pom.xml', 'src/main/java/monapi/App.java', 'src/test/java/monapi/AppTest.java'], web: ['index.html', 'script.js', 'style.css'],
  };
  assert.deepEqual(Object.keys(starterStacks), Object.keys(expected));
  const installed = tool => { try { execFileSync('sh', ['-c', 'command -v ' + tool], { stdio: 'ignore' }); return true; } catch { return false; } };
  for (const [stack, files] of Object.entries(expected)) {
    const { path } = await createRepository({ parent: join(dir, stack), name: 'mon-api', stack });
    assert.deepEqual(git(path, 'ls-files').split('\n').sort(), ['.gitignore', 'README.md', ...files].sort(), stack);
    assert.equal(git(path, 'status', '--porcelain'), '', stack);
    const command = stackTests(stack)?.command;
    assert.equal(Boolean(command), !['none', 'web'].includes(stack), stack);
    // The first test passes wherever the toolchain is installed (Go, Rust and Maven are optional on a machine).
    if (command && installed(command.split(' ')[0])) execFileSync('sh', ['-c', command], { cwd: path, stdio: 'ignore', timeout: 120_000 });
  }
});

test('with GitHub, the repository is created private and pushed by gh; a failure leaves no folder behind', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-new-github-'));
  const originalPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(join(dir, 'bin'));
  const log = join(dir, 'gh.log');
  await writeFile(join(dir, 'bin', 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
[ -f '${dir}/gh-fail' ] && { echo 'HTTP 401' >&2; exit 1; }
source=''
while [ $# -gt 0 ]; do [ "$1" = --source ] && source="$2"; shift; done
git -C "$source" remote add origin "https://github.com/moi/$(basename "$source").git"
`, { mode: 0o700 });
  process.env.PATH = join(dir, 'bin') + delimiter + originalPath;

  const { path, origin } = await createRepository({ parent: dir, name: 'boutique', github: true });
  assert.equal(origin, 'moi/boutique');
  assert.match(await readFile(log, 'utf8'), new RegExp('^repo create boutique --private --source ' + path + ' --remote origin --push\\n$'));

  await writeFile(join(dir, 'gh-fail'), '');
  await assert.rejects(createRepository({ parent: dir, name: 'refusee', github: true }), /La création du dépôt GitHub a échoué/);
  assert.equal(existsSync(join(dir, 'refusee')), false);
});

test('a local repository is linked to GitHub afterwards, created by gh or pushed to an existing empty one', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-link-'));
  const originalPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(join(dir, 'bin'));
  const log = join(dir, 'gh.log');
  await writeFile(join(dir, 'bin', 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
[ -f '${dir}/gh-fail' ] && { echo 'HTTP 422' >&2; exit 1; }
source=''
while [ $# -gt 0 ]; do [ "$1" = --source ] && source="$2"; shift; done
git -C "$source" remote add origin "https://github.com/moi/$(basename "$source").git"
`, { mode: 0o700 });
  process.env.PATH = join(dir, 'bin') + delimiter + originalPath;

  const created = await createRepository({ parent: dir, name: 'carnet' });
  assert.equal(await linkGithub(created.path, { name: 'carnet' }), 'moi/carnet');
  assert.match(await readFile(log, 'utf8'), /^repo create carnet --private --source .*carnet --remote origin --push$/m);
  await assert.rejects(linkGithub(created.path, { name: 'carnet' }), /déjà un remote origin/);

  // A refusal by GitHub leaves the repository local, without a half-configured remote.
  const refused = await createRepository({ parent: dir, name: 'refuse' });
  await writeFile(join(dir, 'gh-fail'), '');
  await assert.rejects(linkGithub(refused.path, { name: 'refuse' }), /La création du dépôt GitHub a échoué/);
  assert.equal(git(refused.path, 'remote'), '');

  // An existing empty GitHub repository: the branch is pushed to it. A local bare repository stands in for GitHub.
  const remote = join(dir, 'vide.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  const existing = await createRepository({ parent: dir, name: 'existant' });
  git(existing.path, 'config', 'url.' + remote + '.insteadOf', 'https://github.com/moi/vide.git');
  assert.equal(await linkGithub(existing.path, { url: 'https://github.com/moi/vide' }), 'moi/vide');
  assert.equal(execFileSync('git', ['-C', remote, 'rev-parse', 'main'], { encoding: 'utf8' }).trim(), git(existing.path, 'rev-parse', 'HEAD'));
  const unreachable = await createRepository({ parent: dir, name: 'injoignable' });
  git(unreachable.path, 'config', 'url.' + join(dir, 'absent.git') + '.insteadOf', 'https://github.com/moi/absent.git');
  await assert.rejects(linkGithub(unreachable.path, { url: 'https://github.com/moi/absent' }), /doit exister et être vide/);
  assert.equal(git(unreachable.path, 'remote'), '');
  await assert.rejects(linkGithub(unreachable.path, { url: 'https://gitlab.com/moi/absent' }), /URL de dépôt github.com valide/);
});

test('a validated proposal is delivered into a local repository only as a fast-forward of its branch', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-deliver-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { path } = await createRepository({ parent: dir, name: 'app' });
  const base = git(path, 'rev-parse', 'HEAD');
  // The reviewed commit lives in a separate revision repository, like the ones missions prepare.
  const revision = join(dir, 'revision');
  execFileSync('git', ['clone', '-q', path, revision]);
  await writeFile(join(revision, 'README.md'), '# app\n\nNouvelle section.\n');
  git(revision, '-c', 'user.name=Equipe', '-c', 'user.email=equipe@example.invalid', 'commit', '-qam', 'Proposition');
  const patch = { sha: git(revision, 'rev-parse', 'HEAD'), base, branch: 'main', path: revision };

  // Local edits that the delivery would overwrite stop it, and the edits stay.
  await writeFile(join(path, 'README.md'), 'brouillon en cours\n');
  await assert.rejects(deliverLocally(path, patch), /modifications locales/);
  assert.equal(await readFile(join(path, 'README.md'), 'utf8'), 'brouillon en cours\n');
  git(path, 'checkout', '-q', '--', 'README.md');

  git(path, 'checkout', '-q', '-b', 'autre');
  await assert.rejects(deliverLocally(path, patch), /sur sa branche main/);
  git(path, 'checkout', '-q', 'main');

  assert.deepEqual(await deliverLocally(path, patch), { state: 'merged', sha: patch.sha, head: patch.sha, local: true });
  assert.equal(git(path, 'rev-parse', 'HEAD'), patch.sha);
  assert.equal(await readFile(join(path, 'README.md'), 'utf8'), '# app\n\nNouvelle section.\n');
  // Running it again after success changes nothing.
  assert.equal((await deliverLocally(path, patch)).state, 'merged');

  // A branch that moved on since the proposal is never rewritten.
  await writeFile(join(path, 'notes.md'), 'ajout manuel\n');
  git(path, 'add', 'notes.md');
  git(path, '-c', 'user.name=Moi', '-c', 'user.email=moi@example.invalid', 'commit', '-qm', 'Ajout manuel');
  const moved = git(path, 'rev-parse', 'HEAD');
  await assert.rejects(deliverLocally(path, { ...patch, base: patch.sha, sha: base }), /a avancé depuis la proposition/);
  assert.equal(git(path, 'rev-parse', 'HEAD'), moved);
});

test('a project created with a new local repository runs a mission and delivers it into main after validation', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-new-project-'));
  try {
    const bin = join(tmp, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
    const engine = `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const files = [{ repo: process.env.LOCAL_AI_TEAM_REPO, path: 'README.md' }];
if (prompt.startsWith('Identifie')) console.log(JSON.stringify({ files }));
else if (prompt.startsWith('Propose')) console.log(JSON.stringify({ summary: 'Présentation du carnet', changes: files.map(file => ({ ...file, content: '# carnet\\n\\nUn carnet partagé.\\n' })) }));
else if (prompt.startsWith('Tu relis')) console.log(JSON.stringify({ verdict: 'ready', comment: 'Correct.' }));
else if (prompt.startsWith('Sélectionne au plus six')) console.log(JSON.stringify({ files: ['README.md'] }));
else console.log('{}');
`;
    for (const name of ['claude', 'codex']) await writeFile(join(bin, name), engine, { mode: 0o700 });
    Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: join(tmp, 'data'), LOCAL_AI_TEAM_PROJECTS_DIR: join(tmp, 'projets'), PATH: bin + delimiter + process.env.PATH });
    const { server } = await import('../server.mjs');
    const request = (url, payload) => new Promise(resolve => {
      const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url,
        headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' } });
      server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolve([this.status, body]); } });
    });
    const state = async () => JSON.parse((await request('/api/state'))[1]);
    const act = async (payload, expected = 200) => {
      const [status, body] = await request('/api/action', payload);
      assert.equal(status, expected, body);
      return JSON.parse(body);
    };

    // No folder given: the repository goes to the projects folder, named after the project.
    const { id: project } = await act({ action: 'project', name: 'Carnet', description: 'Un carnet de notes.', source: 'new', stack: 'node' });
    const repo = (await state()).repos.find(item => item.project === project);
    assert.equal(repo.path, join(tmp, 'projets', 'carnet'));
    assert.equal(repo.local, true);
    assert.deepEqual(repo.test, { mode: 'local', image: '', command: 'npm test', checks: [] });
    process.env.LOCAL_AI_TEAM_REPO = repo.id;

    await act({ action: 'agent', project, name: 'Alex', role: 'Développeur', cli: 'claude', model: 'sonnet' });
    await act({ action: 'agent', project, name: 'Kim', role: 'Tech lead', cli: 'codex', model: 'gpt-5.4' });
    const [developer, reviewer] = (await state()).agents.filter(agent => agent.project === project).map(agent => agent.id);
    // The GitHub workflow needs GitHub.
    await act({ action: 'autonomy', project, mode: 'draft', reviewer, ['developer:' + developer]: 'on', ['repo:' + repo.id]: 'on' }, 400);

    const { id } = await act({ action: 'task', project, kind: 'code', title: 'Présenter le carnet', developer, reviewer, ['repo:' + repo.id]: 'on' });
    let task;
    for (let attempt = 0; attempt < 400 && !['ready', 'changes', 'failed'].includes(task?.status); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25));
      task = (await state()).tasks.find(item => item.id === id);
    }
    assert.equal(task.status, 'ready', task.error);
    assert.equal(task.tests[0].state, 'passed', task.tests[0].output);
    const before = git(repo.path, 'rev-parse', 'HEAD');
    await act({ action: 'taskPublish', project, id, revision: task.candidate, text: 'Présentation du carnet' }, 400);
    await act({ action: 'taskPublish', project, id, revision: task.candidate, text: 'Présentation du carnet', approved: 'on' });

    const done = await state();
    const delivered = done.tasks.find(item => item.id === id);
    assert.equal(delivered.publication.state, 'done');
    assert.equal(delivered.outcomes[repo.id].state, 'merged');
    assert.equal(git(repo.path, 'rev-parse', 'HEAD'), delivered.patches[0].sha);
    assert.equal(git(repo.path, 'rev-parse', 'HEAD~1'), before);
    assert.equal(await readFile(join(repo.path, 'README.md'), 'utf8'), '# carnet\n\nUn carnet partagé.\n');
    assert.ok(done.journal.some(entry => entry.title === 'Intégrée en local : « Présenter le carnet »'));

    // A second repository created from « Ajouter un dépôt », then linked to GitHub afterwards.
    await act({ action: 'repo', project, source: 'new', name: 'site', stack: 'web' });
    const site = (await state()).repos.find(item => item.project === project && item.path === join(tmp, 'projets', 'site'));
    assert.equal(site.local, true);
    assert.equal(site.test, undefined);
    await writeFile(join(bin, 'gh'), `#!/bin/sh
source=''
while [ $# -gt 0 ]; do [ "$1" = --source ] && source="$2"; shift; done
git -C "$source" remote add origin "https://github.com/moi/$(basename "$source").git"
`, { mode: 0o700 });
    await act({ action: 'repoGithub', project, id: site.id });
    const linked = (await state()).repos.find(item => item.id === site.id);
    assert.equal(linked.name, 'moi/site');
    assert.equal(linked.local, undefined);
    await act({ action: 'repoGithub', project, id: site.id }, 400);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
