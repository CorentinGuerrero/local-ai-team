import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createAutomation } from '../../dist/packages/development/automation.js';
import { createReviewQueue } from '../../dist/packages/development/review-queue.js';

const workflowTask = (id, developer, order) => ({ id, kind: 'code', automatic: { policy: 'p' }, developer, reviewer: 'lead', order });

test('the tech lead is reserved only for reviews, one at a time, in queue order', async () => {
  const reservations = new Set();
  let drained = 0;
  const queue = createReviewQueue(reservations, () => { drained++; });
  const first = workflowTask('t1', 'alex', 1);
  const second = workflowTask('t2', 'sam', 2);
  const third = workflowTask('t3', 'kim', 3);
  // Developing does not hold the tech lead: both developers work at the same time.
  reservations.add('alex').add('sam').add('kim');
  assert.ok(!reservations.has('lead'));
  assert.equal(await queue.reserveReviewer(first, () => false), true);
  assert.ok(reservations.has('lead'));

  const waited = [];
  const order = [];
  const secondReview = queue.reserveReviewer(second, () => false, () => waited.push('t2')).then(ok => { order.push('t2'); return ok; });
  await delay(5);
  const thirdReview = queue.reserveReviewer(third, () => false, () => waited.push('t3')).then(ok => { order.push('t3'); return ok; });
  await delay(5);
  assert.deepEqual(waited, ['t2', 't3']);
  assert.deepEqual(queue.awaitedReviewers(), ['lead', 'lead']);

  queue.releaseReviewer(first);
  assert.equal(await secondReview, true);
  await delay(5);
  assert.deepEqual(order, ['t2']);
  queue.releaseReviewer(second);
  assert.equal(await thirdReview, true);
  assert.deepEqual(order, ['t2', 't3']);
  queue.releaseReviewer(third);
  assert.ok(!reservations.has('lead'));
  assert.equal(drained, 3);
  assert.deepEqual(queue.awaitedReviewers(), []);
});

test('a mission canceled while waiting for its review gives up its place', async () => {
  const reservations = new Set(['lead']);
  const queue = createReviewQueue(reservations, () => {});
  let canceled = false;
  const waiting = queue.reserveReviewer(workflowTask('t1', 'alex', 1), () => canceled);
  await delay(5);
  canceled = true;
  queue.wakeReviews();
  assert.equal(await waiting, false);
  assert.deepEqual(queue.awaitedReviewers(), []);
  // Missions outside the workflow keep reserving both agents from the start, as before.
  assert.equal(queue.lazyReviewer({ kind: 'code' }), false);
  assert.equal(queue.lazyReviewer({ kind: 'pull', automatic: {} }), false);
  assert.equal(await queue.reserveReviewer({ kind: 'code', reviewer: 'lead' }, () => false), true);
});

function automation(state, blockedEngines = []) {
  return createAutomation({
    getState: () => state, commit: update => update(state), now: () => '2026-12-05T10:00:00.000Z', clean: value => value || '',
    belongs: (items, id, project) => items.find(item => item.id === id && item.project === project),
    scopedRepos: (project, agent) => state.repos.filter(repo => repo.project === project.id && (!agent.repoIds || agent.repoIds.includes(repo.id))),
    activeTask: task => ['queued', 'building', 'testing', 'reviewing'].includes(task.status),
    engineBlocked: cli => blockedEngines.includes(cli),
  });
}
const agent = (id, cli, extra = {}) => ({ id, project: 'p', name: id, role: 'Développeur', cli, ...extra });

test('the workflow takes a team of developers and gives each issue to a free one, preferring another engine', () => {
  const state = { projects: [{ id: 'p', name: 'Projet' }], repos: [{ id: 'r', project: 'p', name: 'repo', path: '/tmp/r' }], runs: [], tasks: [],
    agents: [agent('alex', 'claude'), agent('sam', 'claude'), agent('kim', 'codex'), agent('lead', 'claude', { role: 'Tech Lead' }), agent('solo', 'codex', { repoIds: [] })] };
  const { configureAutomation, availableDeveloper } = automation(state, ['copilot']);
  const project = state.projects[0];
  const configure = input => configureAutomation(project, { mode: 'draft', 'repo:r': 'on', reviewer: 'lead', ...input });
  assert.throws(() => configure({ 'developer:alex': 'on', 'developer:lead': 'on' }), /Le relecteur ne peut pas être aussi développeur/);
  assert.throws(() => configure({ 'developer:alex': 'on', parallel: '5' }), /entre 1 et 4/);
  assert.throws(() => configure({ 'developer:solo': 'on' }), /solo et le relecteur doivent pouvoir lire/);
  assert.throws(() => configure({ reviewer: '' , 'developer:alex': 'on' }), /au moins un développeur, un relecteur/);
  configure({ 'developer:alex': 'on', 'developer:sam': 'on', 'developer:kim': 'on', parallel: '2' });
  assert.deepEqual(project.autonomy.developers, ['alex', 'sam', 'kim']);
  assert.equal(project.autonomy.developer, 'alex');
  assert.equal(project.autonomy.parallel, 2);
  const policy = project.autonomy.id;

  assert.equal(availableDeveloper(project, project.autonomy, 'r').id, 'alex');
  // Alex develops on Claude Code: the next issue goes to Kim, on Codex, rather than to Sam on the same subscription.
  state.tasks.push({ id: 't1', project: 'p', status: 'building', developer: 'alex', reviewer: 'lead', automatic: { policy } });
  assert.equal(availableDeveloper(project, project.autonomy, 'r').id, 'kim');
  state.tasks.push({ id: 't2', project: 'p', status: 'testing', developer: 'kim', reviewer: 'lead', automatic: { policy } });
  assert.equal(availableDeveloper(project, project.autonomy, 'r').id, 'sam');
  // A tech lead reviewing a workflow mission does not make it busy for the workflow, but a manual mission holds both agents.
  state.tasks.push({ id: 't3', project: 'p', status: 'queued', developer: 'sam', reviewer: 'kim' });
  assert.equal(availableDeveloper(project, project.autonomy, 'r'), undefined);
  state.tasks.length = 0;
  // An engine at its subscription quota leaves its developers aside.
  const blocked = automation(state, ['claude']);
  assert.equal(blocked.availableDeveloper(project, project.autonomy, 'r').id, 'kim');

  // Autonomous merge stays one mission at a time; an unchanged team keeps the policy and its authorizations.
  configure({ 'developer:alex': 'on', 'developer:sam': 'on', 'developer:kim': 'on', parallel: '2' });
  assert.equal(project.autonomy.id, policy);
  state.repos[0].test = { checks: ['tests'] };
  configure({ mode: 'merge', confirmMerge: 'on', 'developer:alex': 'on', parallel: '3' });
  assert.equal(project.autonomy.parallel, 1);
});

test('a workflow saved with one developer keeps its policy when saved again unchanged', () => {
  const state = { projects: [{ id: 'p', name: 'Projet', autonomy: { id: 'old', mode: 'draft', label: 'local-ai-team-ready', repos: ['r'], developer: 'alex', reviewer: 'lead' } }],
    repos: [{ id: 'r', project: 'p', name: 'repo', path: '/tmp/r' }], runs: [], tasks: [], agents: [agent('alex', 'claude'), agent('lead', 'codex')] };
  const { configureAutomation, availableDeveloper } = automation(state);
  const project = state.projects[0];
  assert.equal(availableDeveloper(project, project.autonomy, 'r').id, 'alex');
  configureAutomation(project, { mode: 'draft', developer: 'alex', reviewer: 'lead', 'repo:r': 'on' });
  assert.equal(project.autonomy.id, 'old');
  assert.deepEqual(project.autonomy.developers, ['alex']);
});
