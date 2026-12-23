// Test command of a repository whose tests are not configured, deduced from the files of a commit.
import { createHash } from 'node:crypto';
import { localGit } from './git.js';
import { command as run } from '../core/process.js';

/**
 * Official images the tests may fall back to when a tool is missing on this machine, with the tool, its
 * approximate download size and how to install it locally instead. Only these may be pulled by Local AI Team.
 */
export const officialImages: Record<string, { tool: string; label: string; size: string; brew: string }> = {
  'node:22-alpine': { tool: 'npm', label: 'Node.js', size: '≈ 160 Mo', brew: 'brew install node' },
  'python:3.12-slim': { tool: 'python3', label: 'Python', size: '≈ 150 Mo', brew: 'brew install python' },
  'maven:3-eclipse-temurin-21': { tool: 'mvn', label: 'Maven', size: '≈ 500 Mo', brew: 'brew install maven' },
  'gradle:8-jdk21': { tool: 'gradle', label: 'Gradle', size: '≈ 700 Mo', brew: 'brew install gradle' },
  'golang:1-alpine': { tool: 'go', label: 'Go', size: '≈ 300 Mo', brew: 'brew install go' },
  'rust:1-slim': { tool: 'cargo', label: 'Rust', size: '≈ 800 Mo', brew: 'brew install rust' },
};

/** Whether a tool of the list above is installed on this machine. */
export const hasTool = (tool: string) => /^[a-z0-9]+$/.test(tool)
  ? run('/bin/sh', ['-c', 'command -v ' + tool], { timeout: 5000 }).then(() => true, () => false) : Promise.resolve(false);

/** What the planner is told about the tools of this machine, so it chooses a stack whose tests run here. */
export async function toolchainNote() {
  const tools = Object.values(officialImages);
  const present = await Promise.all(tools.map(({ tool }) => hasTool(tool)));
  const missing = tools.filter((_, index) => !present[index]).map(({ label }) => label);
  if (!missing.length) return '';
  return 'Installés sur cette machine : ' + (tools.filter((_, index) => present[index]).map(({ label }) => label).join(', ') || 'aucun outil reconnu') +
    '. Absents : ' + missing.join(', ') + '. Leurs tests passeraient dans un conteneur, plus lent : préfère une stack installée, sauf si la description en impose une autre.';
}

// The npm default for a package without tests: running it would only fail.
const npmPlaceholder = /no test specified/i;

/**
 * Detects how to run the tests at `sha` from the standard configuration files at the root of the repository.
 * A repository Local AI Team created runs them on this machine; any other one in a container without network,
 * since nobody vetted its code. Returns null when nothing is recognized.
 */
export async function detectTests(path: string, sha: string, { trusted = false, available = hasTool } = {}) {
  const names = (await localGit(path, ['ls-tree', '-r', '-z', '--name-only', sha], { maxBytes: 64_000_000 })).split('\0').filter(Boolean);
  const root = new Set(names.filter(name => !name.includes('/')));
  const read = (file: string) => localGit(path, ['show', sha + ':' + file], { maxBytes: 2_000_000 }).catch(() => '');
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
    if (gradle) return { command: root.has('gradlew') ? './gradlew test' : 'gradle test', image: 'gradle:8-jdk21', source: gradle, tool: root.has('gradlew') ? 'java' : 'gradle' };
    if (root.has('go.mod')) return { command: 'go test ./...', image: 'golang:1-alpine', source: 'go.mod' };
    if (root.has('Cargo.toml')) return { command: 'cargo test', image: 'rust:1-slim', source: 'Cargo.toml' };
    const python = ['pyproject.toml', 'setup.py', 'requirements.txt'].find(file => root.has(file));
    const pythonTests = names.some(name => /(^|\/)test_[^/]*\.py$|_test\.py$/.test(name));
    if (python || pythonTests) {
      const declared = (await Promise.all(['pyproject.toml', 'requirements.txt', 'requirements-dev.txt'].filter(file => root.has(file)).map(read))).join('\n');
      const command = /\bpytest\b/.test(declared) ? 'python3 -m pytest' : 'python3 -m unittest discover' + (names.some(name => name.startsWith('tests/')) ? ' -s tests' : '');
      return { command, image: 'python:3.12-slim', source: python || 'tests Python' };
    }
    // Tests written for the runner of Node, in a repository without a test script.
    const nodeTests = names.filter(name => /\.test\.[cm]?js$|(^|\/)test\/[^/]+\.[cm]?js$/.test(name) && !name.includes('node_modules/'));
    for (const file of nodeTests.slice(0, 5)) {
      if (/['"]node:test['"]/.test(await read(file))) return { command: 'node --test', image: 'node:22-alpine', source: file, tool: 'node' };
    }
    return null;
  };
  const detected = await found();
  if (!detected) return null;
  const { command, image, source } = detected;
  if (!trusted) return { mode: 'container', image, command, checks: [], detected: source };
  // The dependencies are installed automatically only where Local AI Team wrote the code: elsewhere the person decides.
  // A tool missing on this machine sends the tests to its official image; installing the tool stays the better choice.
  const tool = detected.tool || officialImages[image].tool;
  if (await available(tool)) return { mode: 'local', image: '', command, checks: [], install: 'auto', detected: source };
  return { mode: 'container', image, command, checks: [], install: 'auto', detected: source, missing: tool };
}

// Files that list the dependencies of a project: the installed ones are reused while they do not change.
const manifests = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'requirements.txt', 'requirements-dev.txt',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'go.mod', 'go.sum', 'Cargo.toml', 'Cargo.lock'];

/** Folder of the checkout where a container keeps the Maven, Gradle, Go and Cargo downloads, cached like node_modules. */
export const toolCache = '.local-ai-team-deps';

// Maven, Gradle, Go and Cargo download what they need when the tests start, which a container without network
// cannot do: in a container, their downloads are made beforehand. Maven runs Surefire on a filter matching no
// test, since only the test run fetches its JUnit provider; Gradle resolves every configuration; Go compiles
// the tests without running any, which also completes go.sum.
const gradleResolve = 'printf \'%s\\n\' \'allprojects { tasks.register("localAiTeamResolve") { doLast { configurations.findAll { it.canBeResolved }.each { it.resolve() } } } }\' ' +
  '> /tmp/local-ai-team-resolve.gradle && ';

const containerInstalls: [string, (names: Set<string>) => string][] = [
  ['pom.xml', () => 'mvn -q -B dependency:go-offline test \'-Dtest=*#localAiTeamAucunTest\' -Dsurefire.failIfNoSpecifiedTests=false'],
  ['build.gradle', names => gradleResolve + (names.has('gradlew') ? './gradlew' : 'gradle') + ' --no-daemon -q -I /tmp/local-ai-team-resolve.gradle localAiTeamResolve'],
  ['build.gradle.kts', names => gradleResolve + (names.has('gradlew') ? './gradlew' : 'gradle') + ' --no-daemon -q -I /tmp/local-ai-team-resolve.gradle localAiTeamResolve'],
  ['go.mod', () => 'go test -run \'^$\' ./...'],
  ['Cargo.toml', () => 'cargo fetch'],
];
const declares = (text: string) => text.split('\n').some(line => line.trim() && !line.trim().startsWith('#'));

/**
 * The command that installs the dependencies declared at `sha`, and a key of their manifests, or an empty
 * command when there is nothing to install. Node packages are installed without their install scripts;
 * Python ones from requirements files, as published wheels only, so no package code runs during installation.
 */
export async function detectInstall(path: string, sha: string, { mode = 'local' } = {}) {
  const names = new Set((await localGit(path, ['ls-tree', '-z', '--name-only', sha], { maxBytes: 4_000_000 })).split('\0').filter(Boolean));
  const files = Object.fromEntries(await Promise.all(manifests.filter(file => names.has(file))
    .map(async file => [file, await localGit(path, ['show', sha + ':' + file], { maxBytes: 20_000_000 }).catch(() => '')])));
  const key = createHash('sha256').update(JSON.stringify(Object.entries(files))).digest('hex').slice(0, 32);
  if (files['package.json'] !== undefined) {
    let manifest: { dependencies?: Record<string, string>, devDependencies?: Record<string, string> } = {};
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
  const tool = mode === 'container' && containerInstalls.find(([file]) => names.has(file));
  return { command: tool ? tool[1](names) : '', key, tools: Boolean(tool) };
}
