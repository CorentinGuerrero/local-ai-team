import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { formatSharedMemory, parseSharedMemory } from '../core/project-memory.mjs';

test('the shared memory format keeps notes with headings and lessons with their repository', () => {
  const text = formatSharedMemory({ project: 'Planning', date: '2026-11-28', notes: '# Architecture\n\n## Leçons\nUn titre piège.',
    repos: [{ id: 'r', name: 'acme/app' }], lessons: [{ text: 'Les dates\nsont en UTC.', repo: 'r' }, { text: 'Toujours tester le cas vide.' }] });
  assert.deepEqual(parseSharedMemory(text), { notes: '# Architecture\n\n## Leçons\nUn titre piège.',
    lessons: [{ text: 'Les dates sont en UTC.', repo: 'acme/app' }, { text: 'Toujours tester le cas vide.', repo: undefined }] });
  assert.throws(() => parseSharedMemory('# Un README'), /pas une mémoire exportée/);
});

test('a memory exported from one project imports into another as pending lessons without overwriting notes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-shared-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.LOCAL_AI_TEAM_DATA_DIR = join(dir, 'data');
  const repo = join(dir, 'app');
  await mkdir(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { encoding: 'utf8' });
  git('init', '-qb', 'main');
  await writeFile(join(repo, 'README.md'), '# App\n');
  git('add', '.');
  git('commit', '-qm', 'initial');
  const { server } = await import('../server.mjs');
  const headers = { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' };
  const request = (url, payload) => new Promise(done => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url, headers });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, String(body)]); } });
  });
  const act = async (payload, expected = 200) => {
    const [status, body] = await request('/api/action', payload);
    assert.equal(status, expected, body);
    return JSON.parse(body);
  };
  const { id: source } = await act({ action: 'project', name: 'Source' });
  await act({ project: source, action: 'repo', name: 'acme/app', path: repo });
  await act({ project: source, action: 'lessonAdd', text: 'Les dates passent par `src/dates.js`.' });
  await act({ project: source, action: 'memory', text: '# Contexte\nApplication de planning.' });
  const [status, exported] = await request('/api/memory/export?project=' + source);
  assert.equal(status, 200);
  assert.match(exported, /^- Les dates passent par `src\/dates\.js`\.$/m);

  const { id: target } = await act({ action: 'project', name: 'Cible' });
  await act({ project: target, action: 'repo', name: 'acme/app', path: repo });
  const repoId = JSON.parse((await request('/api/state'))[1]).repos.find(item => item.project === target).id;
  await act({ project: target, action: 'memoryImport', repo: repoId }, 400);
  await mkdir(join(repo, '.local-ai-team'));
  const decision = 'Conserver les données existantes. '.repeat(34).trim() + ' Vérifier leur intégrité.';
  assert.ok(decision.length > 300 && decision.length <= 1200);
  const shared = exported.replace('<!-- lessons:end -->', '- ' + decision + '\n\n<!-- lessons:end -->');
  await writeFile(join(repo, '.local-ai-team', 'memoire.md'), shared);
  git('add', '.');
  git('commit', '-qm', 'Partager la mémoire');
  const first = await act({ project: target, action: 'memoryImport', repo: repoId });
  assert.deepEqual([first.added, first.notes], [2, 'imported']);
  const state = JSON.parse((await request('/api/state'))[1]);
  const imported = state.lessons.filter(item => item.project === target);
  const lesson = imported.find(item => item.text.startsWith('Les dates'));
  const longLesson = imported.find(item => item.text === decision);
  assert.equal(longLesson?.status, 'pending');
  await act({ project: target, action: 'lesson', id: longLesson.id, status: 'accepted', text: decision });
  const [, roundTrip] = await request('/api/memory/export?project=' + target);
  assert.equal(parseSharedMemory(roundTrip).lessons[0].text, decision);
  assert.deepEqual([lesson.status, lesson.files, lesson.origin], ['pending', ['src/dates.js'], 'Import · acme/app']);
  assert.equal(await readFile(join(dir, 'data', target + '.md'), 'utf8'), '# Contexte\nApplication de planning.\n');

  await act({ project: target, action: 'memory', text: 'Mes propres notes.' });
  const again = await act({ project: target, action: 'memoryImport', repo: repoId });
  assert.deepEqual([again.added, again.notes], [0, 'kept']);
  assert.equal(await readFile(join(dir, 'data', target + '.md'), 'utf8'), 'Mes propres notes.\n');
});
