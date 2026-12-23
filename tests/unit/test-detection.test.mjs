import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { verifyPatch } from '../../dist/packages/development/containers.js';
import { detectInstall, detectTests } from '../../dist/packages/development/test-detection.js';

test('the test command is deduced from the standard files, on this machine only for repositories Local AI Team created', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-detect-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let count = 0;
  const repo = async files => {
    const path = join(dir, String(count++));
    await mkdir(path);
    execFileSync('git', ['-C', path, 'init', '-q']);
    for (const [file, content] of Object.entries(files)) {
      await mkdir(join(path, dirname(file)), { recursive: true });
      await writeFile(join(path, file), content);
    }
    execFileSync('git', ['-C', path, 'add', '--all']);
    execFileSync('git', ['-C', path, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'base']);
    return detectTests(path, execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), { trusted: true, available: async () => true });
  };
  const command = async files => (await repo(files))?.command ?? null;
  assert.equal(await command({ 'README.md': '# vide' }), null);
  // Node tests without a package.json are run by Node itself; another runner is not guessed.
  assert.equal(await command({ 'planning.test.mjs': "import { test } from 'node:test';\n" }), 'node --test');
  assert.equal(await command({ 'planning.test.js': "import { test } from 'vitest';\n" }), null);
  assert.equal(await command({ 'package.json': '{"scripts":{"test":"vitest run"}}' }), 'npm test');
  // The npm placeholder and a broken package.json are not tests.
  assert.equal(await command({ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' }), null);
  assert.equal(await command({ 'package.json': '{ invalide' }), null);
  assert.equal(await command({ 'pom.xml': '<project/>' }), 'mvn -q test');
  assert.equal(await command({ 'build.gradle.kts': '', gradlew: '#!/bin/sh' }), './gradlew test');
  assert.equal(await command({ 'build.gradle': '' }), 'gradle test');
  assert.equal(await command({ 'go.mod': 'module x' }), 'go test ./...');
  assert.equal(await command({ 'Cargo.toml': '[package]' }), 'cargo test');
  assert.equal(await command({ 'pyproject.toml': '[project]\ndependencies = []\n[tool.pytest.ini_options]\n' }), 'python3 -m pytest');
  assert.equal(await command({ 'pyproject.toml': '[project]', 'tests/test_app.py': '' }), 'python3 -m unittest discover -s tests');
  assert.equal(await command({ 'app/test_core.py': '' }), 'python3 -m unittest discover');
  // Only root files count: a package.json deep in a folder does not make it a Node project.
  assert.equal(await command({ 'docs/package.json': '{"scripts":{"test":"node --test"}}' }), null);

  assert.deepEqual(await repo({ 'go.mod': 'module x' }), { mode: 'local', image: '', command: 'go test ./...', checks: [], install: 'auto', detected: 'go.mod' });
  const path = join(dir, '0');
  const sha = execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  await writeFile(join(path, 'package.json'), '{"scripts":{"test":"node --test"}}');
  execFileSync('git', ['-C', path, 'add', '--all']);
  execFileSync('git', ['-C', path, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'node']);
  const head = execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  // Another repository runs in a container without network; the detection reads the given commit, not the working copy.
  assert.deepEqual(await detectTests(path, head), { mode: 'container', image: 'node:22-alpine', command: 'npm test', checks: [], detected: 'package.json' });
  assert.equal(await detectTests(path, sha), null);
});

test('declared dependencies are installed before the tests, without install scripts, and reused while the manifests do not change', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-install-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'repo');
  await mkdir(path);
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  const save = async files => {
    for (const [file, content] of Object.entries(files)) await writeFile(join(path, file), content);
    git('add', '--all');
    git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'version');
    return git('rev-parse', 'HEAD');
  };
  const install = async files => (await detectInstall(path, await save(files))).command;

  // Nothing declared, nothing installed: a project without dependencies never needs the network.
  assert.equal(await install({ 'package.json': '{"scripts":{"test":"node --test"}}' }), '');
  assert.equal(await install({ 'package.json': '{"dependencies":{"react":"^19.0.0"}}' }), 'npm install --ignore-scripts --no-audit --no-fund');
  assert.equal(await install({ 'package-lock.json': '{}' }), 'npm ci --ignore-scripts --no-audit --no-fund');
  await rm(join(path, 'package.json'));
  await rm(join(path, 'package-lock.json'));
  assert.equal(await install({ 'requirements.txt': '# rien\n' }), '');
  assert.equal(await install({ 'requirements.txt': 'pytest==8.3.0\n', 'requirements-dev.txt': 'ruff\n' }),
    'python3 -m venv .venv && .venv/bin/python -m pip install --quiet --disable-pip-version-check --only-binary=:all: -r requirements.txt -r requirements-dev.txt');

  // The installation runs once per version of the manifests; the copy is restored for the next runs.
  const runs = join(dir, 'runs.log');
  await writeFile(runs, '');
  const config = { mode: /** @type {'local'} */ ('local'), command: 'test "$(python3)" = venv && test -f node_modules/outil/ok',
    install: 'echo installe >> ' + runs + ' && mkdir -p node_modules/outil .venv/bin && touch node_modules/outil/ok && ' +
      'printf "#!/bin/sh\\necho venv\\n" > .venv/bin/python3 && chmod +x .venv/bin/python3' };
  const testDir = join(dir, 'tests');
  const verify = async sha => verifyPatch({ path, sha }, config, testDir);
  const first = git('rev-parse', 'HEAD');
  const passed = await verify(first);
  assert.equal(passed.state, 'passed', passed.output);
  assert.match(passed.output, /Dépendances installées/);
  const again = await verify(first);
  assert.equal(again.state, 'passed', again.output);
  assert.match(again.output, /Dépendances reprises du cache/);
  // A change that leaves the manifests alone keeps the cache; a new dependency installs again.
  assert.equal((await verify(await save({ 'app.py': 'print(1)\n' }))).state, 'passed');
  assert.equal((await verify(await save({ 'requirements.txt': 'pytest==8.3.1\n' }))).state, 'passed');
  assert.equal((await readFile(runs, 'utf8')).trim().split('\n').length, 2);

  // A failed installation fails the tests with its explanation, and the tests do not run.
  const failed = await verifyPatch({ path, sha: first }, { ...config, install: 'echo paquet-inconnu >&2; exit 1' }, testDir);
  assert.equal(failed.state, 'failed');
  assert.match(failed.note, /installation des dépendances a échoué/);
  assert.match(failed.output, /paquet-inconnu/);
  // The cache keeps the most recent installations within its size: with a 1 Mo limit, a new 2 Mo one replaces the others.
  const cache = join(testDir, 'dependencies');
  assert.equal((await readdir(cache)).length, 2);
  process.env.LOCAL_AI_TEAM_DEPS_CACHE_MB = '1';
  t.after(() => { delete process.env.LOCAL_AI_TEAM_DEPS_CACHE_MB; });
  const heavy = await verifyPatch({ path, sha: await save({ 'requirements.txt': 'pytest==8.3.2\n' }) },
    { ...config, install: config.install + ' && head -c 2000000 /dev/zero > node_modules/outil/lourd' }, testDir);
  assert.equal(heavy.state, 'passed', heavy.output);
  assert.equal((await readdir(cache)).length, 1);

  // Without an installation setting, nothing is installed even when dependencies are declared.
  const plain = await verifyPatch({ path, sha: first }, { mode: 'local', command: 'test ! -e node_modules' }, testDir);
  assert.equal(plain.state, 'passed', plain.output);
});

test('a tool missing on this machine sends the tests to its official image, downloaded only once allowed, with a message advising to install it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-missing-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'repo');
  await mkdir(path);
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  await writeFile(join(path, 'go.mod'), 'module carnet\n');
  git('add', '--all');
  git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'go');
  const sha = git('rev-parse', 'HEAD');

  const detected = await detectTests(path, sha, { trusted: true, available: async tool => tool !== 'go' });
  assert.deepEqual(detected, { mode: 'container', image: 'golang:1-alpine', command: 'go test ./...', checks: [], install: 'auto', detected: 'go.mod', missing: 'go' });
  // In a container, the downloads of Go, Maven, Gradle and Cargo are made before the tests; on this machine, by the tools themselves.
  assert.equal((await detectInstall(path, sha, { mode: 'container' })).command, "go test -run '^$' ./...");
  assert.equal((await detectInstall(path, sha)).command, '');

  // A fake engine: it records its calls, knows only the images it pulled, and runs the scripts in the mounted checkout.
  const bin = join(dir, 'bin');
  await mkdir(bin);
  const calls = join(dir, 'calls.log');
  await writeFile(join(bin, 'docker'), `#!/bin/sh
echo "$*" >> ${calls}
case "$1" in
  version) echo 27;;
  image) test -f ${dir}/pulled-"$(echo "$3" | tr ':/' '__')";;
  pull) touch ${dir}/pulled-"$(echo "$3" | tr ':/' '__')";;
  rm) exit 0;;
  run) for arg; do case "$arg" in type=bind,source=*) src=\${arg#type=bind,source=}; src=\${src%%,target=*};; esac; last="$arg"; done
       cd "$src" && /bin/sh -c "$(echo "$last" | sed "s#/workspace#$src#g")";;
esac
`, { mode: 0o700 });
  process.env.PATH = bin + ':' + process.env.PATH;
  process.env.LOCAL_AI_TEAM_CONTAINER_ENGINE = 'docker';
  const testDir = join(dir, 'tests');
  const go = { ...detected, command: 'test -n "$GOMODCACHE" && test "$GOPROXY" = off && echo tests-ok' };
  await writeFile(join(bin, 'go'), '#!/bin/sh\nmkdir -p "$GOMODCACHE" && echo telecharge >> ' + join(dir, 'go.log') + '\n', { mode: 0o700 });

  const refused = await verifyPatch({ path, sha }, go, testDir);
  assert.equal(refused.infrastructure, true);
  assert.match(refused.note, /Go n’est pas installé sur cette machine\. Mieux vaut l’installer \(brew install go\)/);
  assert.match(refused.note, /autorise le téléchargement de l’image officielle golang:1-alpine/);
  assert.doesNotMatch(await readFile(calls, 'utf8'), /^pull/m);

  const allowed = await verifyPatch({ path, sha }, { ...go, pull: true }, testDir);
  assert.equal(allowed.state, 'passed', allowed.output);
  assert.match(allowed.output, /Dépendances installées : go test -run[\s\S]*tests-ok/);
  const log = (await readFile(calls, 'utf8')).split('\n');
  assert.ok(log.includes('pull --quiet golang:1-alpine'));
  // The installation has the network, the tests do not.
  const runs = log.filter(line => line.startsWith('run '));
  assert.doesNotMatch(runs[0], /--network=none/);
  assert.match(runs[0], /go test -run/);
  assert.match(runs[1], /--network=none/);
  // An image outside the official list is never pulled, even when allowed.
  const other = await verifyPatch({ path, sha }, { mode: 'container', image: 'inconnue:1', command: 'true', pull: true }, testDir);
  assert.equal(other.infrastructure, true);
  assert.doesNotMatch(await readFile(calls, 'utf8'), /pull --quiet inconnue/);

  // On this machine, « command not found » is a missing tool, not a fault the developer could fix.
  const notFound = await verifyPatch({ path, sha }, { mode: 'local', command: 'cargo-introuvable test' }, testDir);
  assert.equal(notFound.state, 'failed');
  assert.equal(notFound.infrastructure, true);
  assert.match(notFound.note, /introuvable sur cette machine/);
});
