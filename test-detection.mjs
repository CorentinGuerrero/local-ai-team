// Test command of a repository whose tests are not configured, deduced from the files of a commit.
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
  return trusted ? { mode: 'local', image: '', command, checks: [], detected: source } : { mode: 'container', image, command, checks: [], detected: source };
}
