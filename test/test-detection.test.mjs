import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { detectTests } from '../test-detection.mjs';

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
    return detectTests(path, execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), { trusted: true });
  };
  const command = async files => (await repo(files))?.command ?? null;
  assert.equal(await command({ 'README.md': '# vide' }), null);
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

  assert.deepEqual(await repo({ 'go.mod': 'module x' }), { mode: 'local', image: '', command: 'go test ./...', checks: [], detected: 'go.mod' });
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
