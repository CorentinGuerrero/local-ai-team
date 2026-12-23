import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProjectMemory, lessonDuplicates, lessonOutcomes, lessonPaths, proposeRecurringLessons, rememberReview } from '../../dist/packages/core/project-memory.js';
import { memoryActions } from '../../dist/apps/worker/src/actions/memory.js';

test('recurring review remarks require three distinct non-confidential missions', () => {
  const task = (id, remark, extra = {}) => ({ id, project: 'p', review: { verdict: 'ready', suggestions: [remark, remark] }, ...extra });
  const remark = 'Valider les chemins relatifs avant de lire les fichiers.';
  const state = { lessons: [], tasks: [
    task('private', remark, { confidential: true }),
    task('other-project', remark, { project: 'other' }),
    task('first', remark),
    task('second', 'Valider les chemins relatifs avant de lire les fichiers locaux.'),
  ] };
  proposeRecurringLessons(state, 'p', 'date');
  assert.deepEqual(state.lessons, []);
  const third = task('third', 'Valider les chemins relatifs avant de lire des fichiers.');
  rememberReview(third, { verdict: 'ready', suggestions: [] });
  third.review = null;
  state.tasks.unshift(third);
  proposeRecurringLessons(state, 'p', 'date');
  assert.equal(state.lessons.length, 1);
  const [proposal] = state.lessons;
  assert.equal(proposal.status, 'pending');
  assert.deepEqual(new Set(proposal.missions), new Set(['first', 'second', 'third']));
  proposal.text = 'Texte édité après validation.';
  proposal.status = 'accepted';
  proposeRecurringLessons(state, 'p', 'later');
  assert.equal(state.lessons.length, 1);
});

test('an older partial match cannot split three similar remarks', () => {
  const remarks = [
    '1 2 3 4 5 6 7 8 9 10',
    '1 2 3 4 5 6 7 8 a b',
    '1 2 3 4 5 6 7 a b c',
    '1 2 3 4 5 6 7 a b d',
  ];
  for (const order of [[0, 1, 2, 3], [3, 0, 2, 1]]) {
    const state = { lessons: [], tasks: order.map(id => ({
      id: String(id), project: 'p', reviewRemarks: [remarks[id]],
    })).reverse() };
    proposeRecurringLessons(state, 'p', 'date');
    proposeRecurringLessons(state, 'p', 'later');
    assert.equal(state.lessons.length, 1);
    assert.deepEqual(new Set(state.lessons[0].missions), new Set(['0', '1', '2', '3']));
  }
});

const remarkState = (remarks, fields = () => ({})) => ({ lessons: [], tasks: remarks.map((text, i) =>
  ({ id: 't' + i, project: 'p', reviewRemarks: [text], ...fields(i) })).reverse() });
const emptyList = ['Ajouter un test pour le cas où la liste est vide.', 'Ajoute un test quand la liste est vide.', 'Il manque un test de la liste vide.'];

test('reworded remarks are recognized, unrelated or opposite ones are not', () => {
  const proposals = remarks => {
    const state = remarkState(remarks);
    proposeRecurringLessons(state, 'p', 'date');
    return state.lessons.length;
  };
  assert.equal(proposals(emptyList), 1);
  assert.equal(proposals(emptyList.slice(1)), 0);
  assert.equal(proposals(['Ajouter un test pour la liste vide.', 'Ajouter un test pour la liste nulle.', 'Ajouter un test pour le fichier vide.']), 0);
  const opposite = ['Ne jamais supprimer les fichiers temporaires pendant la revue', 'Supprimer les fichiers temporaires pendant la revue',
    'Il faut supprimer les fichiers temporaires pendant la revue'];
  assert.equal(proposals(opposite), 0);
  assert.deepEqual(lessonDuplicates(opposite.map((text, id) => ({ id: 'o' + id, project: 'opposite', status: 'accepted', text }))), [['o1', 'o2']]);
});

test('a recurring lesson keeps its repository and counts a comparison once', () => {
  const run = fields => {
    const state = remarkState(Array(3).fill(emptyList[0]), fields);
    proposeRecurringLessons(state, 'p', 'date');
    return state;
  };
  const web = run(() => ({ repos: ['web'] }));
  assert.equal(web.lessons[0].repo, 'web');
  assert.equal(run(i => ({ repos: [i ? 'web' : 'api'] })).lessons[0].repo, undefined);
  assert.deepEqual(run(i => i < 2 ? { comparison: { original: 't0', peer: 't' + (1 - i) } } : {}).lessons, []);
  // Another repository is not covered by the lesson of the first one, and never widens it.
  web.lessons[0].status = 'accepted';
  for (let i = 0; i < 3; i++) {
    web.tasks.unshift({ id: 'api' + i, project: 'p', repos: ['api'], reviewRemarks: [emptyList[0]] });
    proposeRecurringLessons(web, 'p', 'later');
    assert.equal(web.lessons.length, i < 2 ? 1 : 2);
  }
  assert.deepEqual(web.lessons.map(lesson => lesson.repo), ['api', 'web']);
});

test('missions already behind a lesson never create a second one when the closest remark moves', () => {
  // Ten words each: seven in common are enough.
  const sequence = ['1 2 3 4 5 6 7 8 9 10', '1 2 3 4 5 6 7 a1 b1 c1', '1 2 3 4 5 8 9 a1 b1 d1', '1 2 3 4 5 a1 b1 c1 d1 e1', '1 2 3 4 a1 b1 c1 d1 e1 f1'];
  for (const status of ['pending', 'accepted', 'dismissed']) {
    const state = { lessons: [], tasks: [] };
    for (const [id, text] of sequence.entries()) {
      state.tasks.unshift({ id: String(id), project: 'p', reviewRemarks: [text] });
      proposeRecurringLessons(state, 'p', 'date');
      if (state.lessons.length) state.lessons[0].status = status;
    }
    assert.equal(state.lessons.length, 1, status);
  }
});

test('a merged lesson can be restored after the kept one is dismissed, and waits for validation', () => {
  const state = { journal: [], lessons: ['Valider les chemins relatifs avant de lire les fichiers.', 'Valider les chemins relatifs avant de lire les fichiers locaux.']
    .map((text, i) => ({ id: 'l' + i, project: 'p', status: 'accepted', text })) };
  const actions = memoryActions({ belongs: (items, id, project) => items.find(item => item.id === id && item.project === project),
    commit: update => update(state), now: () => 'date', addJournal() {}, clean: text => String(text ?? '') });
  actions.lessonRelate({ id: 'l0', projectId: 'p', input: { relation: 'merge', target: 'l1' } });
  actions.lesson({ id: 'l0', projectId: 'p', input: { status: 'dismissed' } });
  assert.throws(() => actions.lessonRestore({ id: 'l1', projectId: 'other' }), /ni fusionnée/);
  actions.lessonRestore({ id: 'l1', projectId: 'p' });
  assert.equal(state.lessons[1].status, 'pending');
  assert.equal(state.lessons[1].replacedBy, undefined);
  actions.lesson({ id: 'l1', projectId: 'p', input: { status: 'accepted' } });
  assert.equal(state.lessons[1].status, 'accepted');
});

test('failed tests alone are not corrections requested by the review', () => {
  const events = [{ label: 'Corrections demandées' }];
  const memoryUsed = { lessons: [{ id: 'lesson', matched: true }] };
  const corrections = review => lessonOutcomes([{ memoryUsed, events, review }]).get('lesson').pertinent.corrections;
  assert.equal(corrections({ verdict: 'ready' }), 0);
  assert.equal(corrections({ verdict: 'changes' }), 1);
});

test('lesson outcomes count each public mission once and preserve relevance across passes', () => {
  const task = (matched, fields = {}) => ({ memoryUsed: { lessons: [{ id: 'lesson', matched }] }, ...fields });
  const results = lessonOutcomes([
    task(true, { attempt: 1, patches: [{ id: 'repo' }], outcomes: { repo: { state: 'merged' } } }),
    task(false, { attempt: 2, review: { verdict: 'changes' }, automatic: { stage: 'merged' } }),
    task(false, { memoryUsed: { lessons: [{ id: 'lesson', matched: true }, { id: 'lesson', matched: false }] } }),
    task(true, { confidential: true, review: { verdict: 'changes' } }),
  ]);
  assert.deepEqual(results.get('lesson'), {
    pertinent: { transmissions: 2, firstPass: 1, corrections: 0 },
    recent: { transmissions: 1, firstPass: 0, corrections: 1 },
  });
});

test('human confirmation merges or relates lessons, retaining history and sending decision details', async () => {
  const lesson = (id, text, fields = {}) => ({ id, project: 'p', status: 'accepted', text, ...fields });
  const decision = { author: 'Camille', date: '2026-12-01', reason: 'Garder la compatibilité', alternatives: 'Migrer toutes les données' };
  const keeper = lesson('keeper', 'Valider les chemins relatifs avant de lire les fichiers.', { decision, repo: 'repo' });
  const duplicate = lesson('duplicate', 'Valider les chemins relatifs avant de lire les fichiers locaux.', { missions: ['source'] });
  const outdated = lesson('old', 'Les anciens chemins sont acceptés.');
  const opposite = lesson('opposite', 'Autoriser tout chemin du projet.');
  const state = { lessons: [keeper, duplicate, outdated, opposite], journal: [] };
  const belongs = (items, id, project) => items.find(item => item.id === id && item.project === project);
  const memory = createProjectMemory({
    getState: () => state, memoryPath: () => '', now: () => decision.date,
    memory: { context: (_, { lessons }) => ({ leçons: lessons.map(item => item.text),
      picks: { leçons: lessons.map((_, position) => ({ position, matched: true })), journal: [], notes: [] } }) },
  });
  assert.deepEqual(lessonDuplicates(state.lessons), [['keeper', 'duplicate']]);
  assert.equal((await memory.memoryContext('p', '', [])).leçons.length, 4);
  const journal = [];
  const { lessonRelate } = memoryActions({ belongs, commit: update => update(state), now: () => decision.date, addJournal: (...entry) => journal.push(entry) });
  const relate = (relation, target) => lessonRelate({ id: keeper.id, projectId: 'p', input: { relation, target } });
  const contradict = (id, target) => lessonRelate({ id, projectId: 'p', input: { relation: 'contradict', target } });
  contradict(duplicate.id, opposite.id);
  assert.throws(() => contradict(opposite.id, duplicate.id), /déjà enregistrée/);
  assert.equal(journal.length, 1);
  const pairs = lessonDuplicates(state.lessons);
  assert.equal(lessonDuplicates(structuredClone(state.lessons))[0], pairs[0]);
  relate('merge', duplicate.id);
  assert.equal(keeper.repo, undefined);
  relate('replace', outdated.id);
  assert.equal(state.lessons.length, 4);
  assert.deepEqual(keeper.missions, ['source']);
  assert.deepEqual(duplicate.replacedBy, { id: keeper.id, date: decision.date, merged: true });
  assert.equal(outdated.replacedBy.id, keeper.id);
  assert.deepEqual(opposite.contradicts.map(link => link.id), [keeper.id]);
  assert.equal(keeper.contradicts[0].id, opposite.id);
  const { leçons, trace } = await memory.memoryContext('p', '', []);
  assert.deepEqual(trace.lessons.map(item => item.id), ['keeper', 'opposite']);
  for (const value of Object.values(decision)) assert.ok(leçons[0].includes(value));
  assert.deepEqual(lessonDuplicates(state.lessons), []);
});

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
