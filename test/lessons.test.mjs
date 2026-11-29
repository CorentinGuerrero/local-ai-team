import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProjectMemory, lessonPaths } from '../project-memory.mjs';

test('lesson paths come from backquotes and file-like names, never from URLs or traversal', () => {
  assert.deepEqual(lessonPaths('Toujours passer par `src/api/client.ts` et relire docs/setup.md, pas https://x.dev/a.js ni `../secret.json`.'),
    ['src/api/client.ts', 'docs/setup.md']);
  assert.deepEqual(lessonPaths('Une convention sans fichier.'), []);
});

test('accepted lessons become stale after repeated changes to their files or once their files disappear', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-lessons-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { encoding: 'utf8', env: { ...process.env, ...dated } });
  // The initial commit predates the lessons; the later ones follow their validation.
  let dated = { GIT_COMMITTER_DATE: new Date(Date.now() - 3_600_000).toISOString(), GIT_AUTHOR_DATE: new Date(Date.now() - 3_600_000).toISOString() };
  git('init', '-qb', 'main');
  await writeFile(join(dir, 'planning.js'), 'export const v = 0;\n');
  await writeFile(join(dir, 'legacy.js'), 'export const old = true;\n');
  git('add', '.');
  git('commit', '-qm', 'initial');
  dated = {};
  const past = new Date(Date.now() - 60_000).toISOString();
  let state = {
    repos: [{ id: 'r', project: 'p', name: 'app', path: dir }], journal: [],
    lessons: [
      { id: 'busy', project: 'p', status: 'accepted', text: 'Le planning vide affiche Jour de repos.', files: ['planning.js'], date: past, decided: past },
      { id: 'gone', project: 'p', status: 'accepted', text: 'Ne pas toucher `legacy.js`.', files: ['legacy.js'], date: past, decided: past },
      { id: 'calm', project: 'p', status: 'accepted', text: 'Sans fichier.', date: past },
    ],
  };
  const memory = createProjectMemory({
    getState: () => state, commit(update) { const next = structuredClone(state); update(next); state = next; },
    belongs: (items, id, project) => items.find(item => item.id === id && item.project === project),
    memory: { context: () => Object.defineProperty({ notes: '', leçons: [], journal: [] }, 'picks', { value: { notes: [], leçons: [], journal: [] } }) },
    now: () => new Date().toISOString(), localStamp: date => date, memoryPath: () => join(dir, 'none.md'), journalPath: () => join(dir, 'journal.md'),
  });
  await memory.reviewLessons('p', { force: true });
  assert.equal(state.lessons.find(item => item.id === 'busy').review.stale, false);
  for (let index = 1; index <= 3; index++) {
    await writeFile(join(dir, 'planning.js'), 'export const v = ' + index + ';\n');
    git('commit', '-qam', 'change ' + index);
  }
  git('rm', '-q', 'legacy.js');
  git('commit', '-qm', 'remove legacy');
  await memory.reviewLessons('p', { force: true });
  const lesson = id => state.lessons.find(item => item.id === id);
  assert.deepEqual([lesson('busy').review.commits, lesson('busy').review.stale], [3, true]);
  assert.deepEqual([lesson('gone').review.missing, lesson('gone').review.stale], [['legacy.js'], true]);
  assert.equal(lesson('calm').review, undefined);
  assert.equal(state.journal.filter(entry => entry.title === 'Leçon à revalider').length, 2);
  await memory.reviewLessons('p', { force: true });
  assert.equal(state.journal.filter(entry => entry.title === 'Leçon à revalider').length, 2, 'une leçon déjà signalée ne l’est pas deux fois');

  let sent;
  const traced = createProjectMemory({ ...memory, getState: () => state, commit() {}, belongs() {}, now: () => '', localStamp: date => date,
    memoryPath: () => join(dir, 'none.md'), journalPath: () => join(dir, 'journal.md'),
    memory: { context: (_, input) => { sent = input; return Object.defineProperty({}, 'picks', { value: { notes: [], leçons: [], journal: [] } }); } } });
  await traced.memoryContext('p', 'brief', []);
  assert.ok(sent.lessons.find(item => item.id === 'busy').text.startsWith('[À revalider'));
  assert.equal(sent.lessons.find(item => item.id === 'calm').text, 'Sans fichier.');
});
