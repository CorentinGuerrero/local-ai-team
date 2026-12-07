// Test command of a repository whose tests are not configured, deduced from the files of a commit.
import { createHash } from 'node:crypto';
import { localGit } from './git.mjs';

// The npm default for a package without tests: running it would only fail.
const npmPlaceholder = /no test specified/i;

/**
 * Detects how to run the tests at `sha` from the standard configuration files at the root of the repository.
 * A repository Local AI Team created runs them on this machine; any other one in a container without network,
 * since nobody vetted its code. Returns null when nothing is recognized.
 */
export async function detectTests(path, sha, { trusted = false } = {}) {
  const names = (await localGit(path, ['ls-tree', '-r', '-z', '--name-only', sha], { maxBytes: 64_000_000 })).split('\0').filter(Boolean);
  const root = new Set(names.filter(name => !name.includes('/')));
  const read = file => localGit(path, ['show', sha + ':' + file], { maxBytes: 2_000_000 }).catch(() => '');
  const found = async () => {
    if (root.has('package.json')) {
      let script = '';
      try {
        script = JSON.parse(await read('package.json'))?.scripts?.test || '';
      } catch {
        script = '';
      }
      if (script && !npmPlaceholder.test(script)) return { command: 'npm test', image: 'node:22-alpine', source: 'package.json' };
    }
    if (root.has('pom.xml')) return { command: 'mvn -q test', image: 'maven:3-eclipse-temurin-21', source: 'pom.xml' };
    const gradle = ['build.gradle', 'build.gradle.kts'].find(file => root.has(file));
    if (gradle) return { command: root.has('gradlew') ? './gradlew test' : 'gradle test', image: 'gradle:8-jdk21', source: gradle };
    if (root.has('go.mod')) return { command: 'go test ./...', image: 'golang:1.22', source: 'go.mod' };
    if (root.has('Cargo.toml')) return { command: 'cargo test', image: 'rust:1', source: 'Cargo.toml' };
    const python = ['pyproject.toml', 'setup.py', 'requirements.txt'].find(file => root.has(file));
    const pythonTests = names.some(name => /(^|\/)test_[^/]*\.py$|_test\.py$/.test(name));
    if (python || pythonTests) {
      const declared = (await Promise.all(['pyproject.toml', 'requirements.txt', 'requirements-dev.txt'].filter(file => root.has(file)).map(read))).join('\n');
      const command = /\bpytest\b/.test(declared) ? 'python3 -m pytest' : 'python3 -m unittest discover' + (names.some(name => name.startsWith('tests/')) ? ' -s tests' : '');
      return { command, image: 'python:3.12-slim', source: python || 'tests Python' };
    }
    return null;
  };
  const detected = await found();
  if (!detected) return null;
  const { command, image, source } = detected;
  // The dependencies are installed automatically only where Local AI Team wrote the code: elsewhere the person decides.
  return trusted ? { mode: 'local', image: '', command, checks: [], install: 'auto', detected: source }
    : { mode: 'container', image, command, checks: [], detected: source };
}

// Files that list the dependencies of a project: the installed ones are reused while they do not change.
const manifests = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'requirements.txt', 'requirements-dev.txt'];
const declares = text => text.split('\n').some(line => line.trim() && !line.trim().startsWith('#'));

/**
 * The command that installs the dependencies declared at `sha`, and a key of their manifests, or an empty
 * command when there is nothing to install. Node packages are installed without their install scripts;
 * Python ones from requirements files, as published wheels only, so no package code runs during installation.
 */
export async function detectInstall(path, sha) {
  const names = new Set((await localGit(path, ['ls-tree', '-z', '--name-only', sha], { maxBytes: 4_000_000 })).split('\0').filter(Boolean));
  const files = Object.fromEntries(await Promise.all(manifests.filter(file => names.has(file))
    .map(async file => [file, await localGit(path, ['show', sha + ':' + file], { maxBytes: 20_000_000 }).catch(() => '')])));
  const key = createHash('sha256').update(JSON.stringify(Object.entries(files))).digest('hex').slice(0, 32);
  if (files['package.json'] !== undefined) {
    let manifest = {};
    try {
      manifest = JSON.parse(files['package.json']) || {};
    } catch {
      manifest = {};
    }
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
    if (Object.keys(dependencies).length) {
      const locked = files['package-lock.json'] !== undefined || files['npm-shrinkwrap.json'] !== undefined;
      return { command: (locked ? 'npm ci' : 'npm install') + ' --ignore-scripts --no-audit --no-fund', key };
    }
  }
  const requirements = ['requirements.txt', 'requirements-dev.txt'].filter(file => files[file] !== undefined && declares(files[file]));
  if (requirements.length) {
    return { command: 'python3 -m venv .venv && .venv/bin/python -m pip install --quiet --disable-pip-version-check --only-binary=:all: ' +
      requirements.map(file => '-r ' + file).join(' '), key };
  }
  return { command: '', key };
}
