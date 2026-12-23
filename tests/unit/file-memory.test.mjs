import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMemory } from '../../dist/packages/core/memory.js';
import { createProjectMemory, rememberReview } from '../../dist/packages/core/project-memory.js';
import { openStateStore } from '../../dist/packages/database/storage.js';

const utc = 'Convertir les dates en UTC avant de les enregistrer.';
const mission = (id, extra = {}) => ({ id, project: 'p', kind: 'code', title: 'Mission ' + id, date: '2026-12-01T10:00:00.000Z', repos: ['app'],
  patches: [{ id: 'app', files: ['src/billing.ts'] }], review: { verdict: 'changes', comment: '', comments: [{ path: 'src/billing.ts', line: 3, body: utc }] }, ...extra });
const app = { id: 'app', name: 'App' };
const service = (state, store = {}) => createProjectMemory({ getState: () => ({ lessons: [], journal: [], tasks: [], ...state }),
  memory: createMemory(store, { embedModel: '' }), now: () => '', localStamp: date => date, memoryPath: () => '' });
const read = (state, { files = [{ repo: 'app', path: 'src/billing.ts' }], brief = 'Nouvelle mission', repos = [app], index = false, id, readers } = {}) =>
  service(state).memoryContext('p', brief, repos, files, index, readers, id);

test('a past review remark reaches the next mission on the same file, with its reason and source', async () => {
  const state = { tasks: [mission('old')] };
  const context = await read(state);
  assert.equal(context.remarquesDeRevue.length, 1);
  assert.match(context.remarquesDeRevue[0], /^src\/billing\.ts · mission « Mission old » \(2026-12-01\) : Convertir les dates/);
  assert.deepEqual(context.trace.remarks[0].because, { relation: 'review', path: 'src/billing.ts', mission: { id: 'old', title: 'Mission old', project: 'p' } });
  // The brief may name the file before any is known.
  assert.equal((await read(state, { files: [], brief: 'Corrige `src/billing.ts`' })).remarquesDeRevue.length, 1);
});

test('without history on the file, the context is the same as before', async () => {
  const lessons = [{ id: 'l', project: 'p', status: 'accepted', text: 'Règle' }];
  for (const options of [{ files: [{ repo: 'app', path: 'src/other.ts' }] }, { files: [] }]) {
    const context = await read({ lessons, tasks: [mission('old')] }, options);
    assert.deepEqual(context, { notes: '', leçons: ['Règle'], journal: [] });
    assert.ok(!('remarks' in context.trace));
  }
});

test('remarks stay inside their project, repository and permissions, and never leave a confidential mission', async () => {
  const none = async (state, options) => assert.equal((await read(state, options)).remarquesDeRevue, undefined);
  await none({ tasks: [mission('secret', { confidential: true })] });
  await none({ tasks: [mission('other', { project: 'q' })] });
  await none({ tasks: [mission('api', { repos: ['api'], patches: [{ id: 'api', files: ['src/billing.ts'] }] })] });
  await none({ tasks: [mission('api', { repos: ['api'] })] }, { files: ['src/billing.ts'] });
  await none({ tasks: [mission('old')] }, { readers: [{ capabilities: [] }] });
  // Its own remarks already reach a mission as feedback; the variants of a comparison must not share theirs.
  await none({ tasks: [mission('old')] }, { id: 'old' });
  await none({ tasks: [mission('a'), mission('b', { comparison: { original: 'a' } })] }, { id: 'b' });
});

test('with several repositories, a remark is kept only when its file belongs to one of them', async () => {
  const both = file => [{ id: 'app', files: ['src/billing.ts'] }, { id: 'api', files: [file] }];
  const repos = ['app', 'api'];
  assert.equal((await read({ tasks: [mission('m', { repos, patches: both('api.ts') })] })).remarquesDeRevue.length, 1);
  assert.equal((await read({ tasks: [mission('m', { repos, patches: both('src/billing.ts') })] })).remarquesDeRevue, undefined);
});

test('a lesson replaces its remark, and a dismissed one does not come back through it', async () => {
  for (const lesson of [{ status: 'accepted' }, { status: 'dismissed' }, { status: 'accepted', replacedBy: { id: 'x' } }]) {
    const context = await read({ tasks: [mission('old')], lessons: [{ id: 'l', project: 'p', text: 'Règle éditée', recurringRemark: utc, ...lesson }] });
    assert.equal(context.remarquesDeRevue, undefined);
  }
  const pending = await read({ tasks: [mission('old')], lessons: [{ id: 'l', project: 'p', text: utc, status: 'pending' }] });
  assert.equal(pending.remarquesDeRevue.length, 1);
});

test('a recurring lesson without files is promoted by the missions behind it', async () => {
  const lessons = [...Array.from({ length: 50 }, (_, i) => ({ id: 'l' + i, project: 'p', status: 'accepted', text: 'Autre règle ' + i })),
    { id: 'utc', project: 'p', status: 'accepted', text: 'Tout en UTC', recurringRemark: utc, missions: ['old'] },
    { id: 'direct', project: 'p', status: 'accepted', text: 'Arrondir', files: ['src/billing.ts'], missions: ['old', 'secret'] }];
  const context = await read({ tasks: [mission('old'), mission('secret', { confidential: true })], lessons });
  assert.deepEqual(context.leçons.slice(0, 2), ['Arrondir', 'Tout en UTC']);
  const source = { id: 'old', title: 'Mission old', project: 'p' };
  assert.deepEqual(context.trace.lessons.slice(0, 2).map(item => item.because), [
    { relation: 'file', path: 'src/billing.ts', mission: source }, { relation: 'mission', path: 'src/billing.ts', mission: source }]);
});

test('remarks share the budget of the lessons and repeated ones are sent once', async () => {
  const lessons = Array.from({ length: 40 }, (_, i) => ({ id: 'l' + i, project: 'p', status: 'accepted', text: ('Règle ' + i + ' ').padEnd(400, 'x') }));
  const subjects = ['Alpha bravo charlie delta', 'Echo foxtrot golf hotel', 'India juliet kilo lima', 'Mike november oscar papa',
    'Quebec romeo sierra tango', 'Uniform victor whisky xray', 'Zoulou orange citron prune'];
  const tasks = subjects.map((subject, i) => mission('m' + i, { review: { verdict: 'changes', comment: '',
    comments: [{ path: 'src/billing.ts', line: 1, body: subject + ' ' + String(i).repeat(900) }] } }));
  const before = await read({ lessons, tasks: [] });
  const after = await read({ lessons, tasks });
  const size = context => [...context.leçons, ...(context.remarquesDeRevue || [])].reduce((sum, text) => sum + text.length + 2, 0);
  assert.ok(after.remarquesDeRevue.length >= 3 && after.remarquesDeRevue.length <= 5);
  assert.ok(size(after) <= 8_002 && size(before) <= 8_002, size(after) + ' ' + size(before));
  assert.equal((await read({ tasks: [mission('a'), mission('b'), mission('c')] })).remarquesDeRevue.length, 1);
});

test('a remark survives the reviews that follow and a restart, without duplicates', async t => {
  const task = mission('old', { review: null });
  rememberReview(task, { verdict: 'changes', comments: [{ path: './src/billing.ts', line: 3, body: utc }] });
  task.review = { verdict: 'changes', comment: '', comments: [{ path: './src/billing.ts', line: 3, body: utc }] };
  rememberReview(task, { verdict: 'ready', comments: [] });
  task.review = { verdict: 'ready', comment: '', comments: [] };
  assert.deepEqual(task.fileRemarks, [{ repo: 'app', path: 'src/billing.ts', text: utc }]);
  const secret = mission('secret', { confidential: true });
  rememberReview(secret, secret.review);
  assert.equal(secret.fileRemarks, undefined);

  const dir = await mkdtemp(join(tmpdir(), 'lat-files-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // The second mission was stored before this feature: its remark is read from its review.
  const before = openStateStore(dir);
  before.save({ ...before.load(), lessons: [], journal: [], tasks: [task, mission('ancient', { review: { verdict: 'changes', comment: '',
    comments: [{ path: 'src/billing.ts', line: 9, body: 'Tester le montant nul avant la division.' }] } })] });
  before.close();
  const store = openStateStore(dir);
  const context = await service(store.load(), store).memoryContext('p', '', [app], ['src/billing.ts']);
  store.close();
  assert.equal(context.remarquesDeRevue.length, 2);
});

test('the native index lists past remarks by path, and traces of successive steps merge', async () => {
  const state = { tasks: [mission('old')], lessons: [{ id: 'l', project: 'p', status: 'accepted', text: 'Règle', files: ['src/a.ts'] }] };
  const first = await read(state, { files: [], index: true });
  const lines = first.lessonIndex.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines[0], { path: 'src/a.ts', leçons: ['Règle'] });
  assert.equal(lines[1].path, 'src/billing.ts');
  assert.match(lines[1].remarquesDeRevue[0], /UTC/);
  const { mergeTrace } = service(state);
  const second = await read(state);
  const merged = mergeTrace(mergeTrace(first.trace, second.trace), second.trace);
  assert.equal(merged.remarks.length, 1);
  assert.ok(!('remarks' in mergeTrace(first.trace, first.trace)));
});

test('before any file is known, a mission receives the remarks closest to its brief', async () => {
  const about = (id, path, body) => mission(id, { patches: [{ id: 'app', files: [path] }], review: { comments: [{ path, line: 1, body }] } });
  const state = { tasks: [about('export', 'src/exportFactures.ts', 'Échapper les séparateurs du fichier.'),
    about('dates', 'src/time.ts', 'Convertir les dates des clients en UTC.'), about('other', 'src/index.ts', 'Fermer la connexion en cas d’erreur.')] };
  const first = brief => read(state, { files: [], brief, id: 'new' });
  const byPath = await first('Corriger l’export des factures vides');
  assert.deepEqual(byPath.trace.remarks.map(item => item.because), [
    { relation: 'brief', path: 'src/exportFactures.ts', mission: { id: 'export', title: 'Mission export', project: 'p' } }]);
  assert.deepEqual((await first('Afficher les dates des clients')).trace.remarks.map(item => item.because.path), ['src/time.ts']);
  // One shared word in the text, or a generic folder, is not enough.
  for (const brief of ['Trier les clients', 'Relire src/index', 'Changer la couleur du bouton']) assert.equal((await first(brief)).remarquesDeRevue, undefined, brief);
  // Known files, or a context read outside a mission, never use the wording.
  assert.equal((await read(state, { brief: 'export des factures', id: 'new' })).remarquesDeRevue, undefined);
  assert.equal((await read(state, { files: [], brief: 'export des factures' })).remarquesDeRevue, undefined);
});
