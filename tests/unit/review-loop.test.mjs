import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMissions } from '../../dist/packages/development/missions.js';
import { correctionLimit, trackBlockers } from '../../dist/packages/development/review-loop.js';

test('a paused mission is stopped with its work kept, then allowed a new cycle', () => {
  const patches = [{ id: 'repo', name: 'web', diff: '+ travail', sha: 'a' }];
  const state = { inbox: [], runs: [], agents: [{ id: 'dev', cli: 'claude' }, { id: 'lead', cli: 'claude' }], tasks: [{ id: 'mission', project: 'p', kind: 'code',
    title: 'Mission', instructions: 'Brief', developer: 'dev', reviewer: 'lead', repos: ['repo'], status: 'changes', attempt: 4, autoFix: true, fixRounds: 3,
    correctionRounds: 3, patches, tests: [], review: { verdict: 'changes', comment: 'Encore un défaut.' },
    loop: { state: 'paused', date: 'now', rounds: 3, limit: 3 } }] };
  const { newCycle, stopLoop } = createMissions({ getState: () => state, commit: change => change(state), now: () => 'now', addJournal() {}, drainQueue() {},
    belongs: (items, id) => items.find(item => item.id === id), activeTask: () => false, scopedRepos: () => [{ id: 'repo' }],
    modelName: () => '', clean: value => value || '', nextQueueOrder: () => 1 });
  const project = { id: 'p' };
  const task = () => state.tasks[0];

  stopLoop(project, task());
  assert.deepEqual([task().loop.state, task().status, task().patches], ['stopped', 'changes', patches]);
  assert.throws(() => stopLoop(project, task()), /pas en pause/);

  newCycle(project, task(), 'Garde l’API actuelle.');
  assert.deepEqual([task().loop, task().status, task().fixRounds, task().correctionRounds], [null, 'queued', 0, 4]);
  assert.match(task().instructions, /^Brief\n\nConsignes complémentaires\nGarde l’API actuelle\.$/);
  assert.equal(task().feedback.review, 'Encore un défaut.');
  assert.deepEqual(task().patches, patches);
});

test('the correction limit is three unless the project sets it', () => {
  assert.equal(correctionLimit({}), 3);
  assert.equal(correctionLimit({ maxCorrections: 0 }), 0);
  assert.equal(correctionLimit({ maxCorrections: 5 }), 5);
  assert.equal(correctionLimit({ maxCorrections: 99 }), 3);
});

test('blocking points are told apart as resolved, persisting and new', () => {
  const first = trackBlockers([], { verdict: 'changes', blockers: [{ id: '', status: 'new', text: 'Entrée non validée' }, { id: '', status: 'new', text: 'Test manquant' }] });
  assert.deepEqual(first.map(point => point.status), ['new', 'new']);
  const second = trackBlockers(first, { verdict: 'changes', blockers: [{ id: 'p1', status: 'resolved', text: 'Entrée validée' },
    { id: '', status: 'new', text: 'Régression du tri' }] });
  assert.deepEqual(second.map(point => [point.id, point.status]), [['p1', 'resolved'], ['p2', 'persisting'], ['p3', 'new']]);
  const approved = trackBlockers(second, { verdict: 'ready', blockers: [] });
  assert.ok(approved.every(point => point.status === 'resolved'));
});

test('a refusal without listed points and failing tests still show what blocks', () => {
  const refused = trackBlockers([], { verdict: 'changes', comment: 'Le calcul est faux.\nDétail.' });
  assert.deepEqual(refused.map(point => point.text), ['Le calcul est faux.']);
  const failing = trackBlockers([], { verdict: 'ready' }, [{ repo: 'web' }]);
  assert.deepEqual(failing.map(point => [point.text, point.status]), [['Tests en échec : web', 'new']]);
  assert.equal(trackBlockers(failing, { verdict: 'changes', blockers: [{ text: 'Autre défaut' }] })[0].status, 'resolved');
});
