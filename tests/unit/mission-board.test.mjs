import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missionBoard } from '../../dist/apps/api/missions.js';
import { missionPhase } from '../../dist/packages/missions/board.js';
import { boardSchema } from '../../dist/packages/contracts/missions.js';

test('mission board scopes agent and task data and omits confidential content', () => {
  const state = {
    projects: [{ id: 'a', name: 'Projet', notes: 'secret' }, { id: 'b', modules: ['communication'] }],
    agents: [{ id: 'tl', project: 'a', name: 'Alice' }, { id: 'tl', project: 'b', name: 'Bob' }],
    tasks: [
      { id: '1', project: 'a', status: 'reviewing', confidential: true, title: 'secret', reviewer: 'tl', patches: [{ diff: 'secret' }] },
      { id: '2', project: 'b', status: 'failed', title: 'secret' },
    ],
  };
  const reply = (code, body) => ({ code, body });
  for (const id of ['b', 'missing']) assert.equal(missionBoard(state, id, reply).code, 404);
  const { code, body } = missionBoard(state, 'a', reply);
  assert.equal(code, 200);
  assert.deepEqual(body.project, { id: 'a', name: 'Projet' });
  assert.equal(body.missions.length, 1);
  assert.equal(body.missions[0].agent, 'Alice');
  assert.doesNotMatch(JSON.stringify(body), /secret/);
  assert.equal(boardSchema.safeParse({ ...body, missions: [{ ...body.missions[0], phase: 'unknown' }] }).success, false);
});

test('early publication does not hide a review, failed tests or a completed merge', () => {
  const early = { publication: { state: 'done', early: true } };
  assert.deepEqual(missionPhase({ ...early, status: 'reviewing' }), ['active', 'Revue']);
  assert.deepEqual(missionPhase({ ...early, status: 'changes', retryTests: true }), ['attention', 'Tests bloqués']);
  assert.deepEqual(missionPhase({ ...early, status: 'ready' }), ['published', 'Publiée']);
  assert.deepEqual(missionPhase({ ...early, automatic: { stage: 'merged' } }), ['closed', 'Fusionnée']);
  assert.deepEqual(missionPhase({ status: 'queued', waiting: { daily: true } }), ['queued', 'Quota atteint']);
  assert.deepEqual(missionPhase({ status: 'ready' }), ['attention', 'À valider']);
});
