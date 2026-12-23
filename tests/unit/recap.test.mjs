import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderPage } from '../support/web.mjs';

globalThis.document = { getElementById: () => ({ classList: { toggle() {} } }) };
const { view } = await import('../../dist/apps/web/src/ui.js');
const { nextVisit, recordVisit, recapEntries } = await import('../../dist/apps/web/src/recap.js');
const { taskState } = await import('../../dist/apps/web/src/missions.js');

const MINUTE = 60_000;
const since = Date.parse('2026-12-22T18:00:00Z');
const at = hours => new Date(since + hours * 60 * MINUTE).toISOString();
const task = (id, project, status, hours, more = {}) => ({ id, project, kind: 'code', title: 'Mission ' + id, status, repos: [], developer: 'dev', reviewer: 'tl',
  date: at(-50), events: [{ label: 'Mise en file', date: at(-50) }, { label: 'Fin', date: at(hours) }], ...more });
function state() {
  return { projects: [{ id: 'p', name: 'Planning', modules: ['dev'] }, { id: 'o', name: 'Site', modules: ['dev'] },
    { id: 'x', name: 'Démo', modules: ['dev'], sample: true }, { id: 'c', name: 'Posts', modules: ['communication'] }],
  agents: [{ id: 'dev', project: 'p', name: 'Camille', role: 'Développeur', cli: 'codex' }, { id: 'tl', project: 'p', name: 'Sam', role: 'Tech Lead', cli: 'claude' }],
  repos: [{ id: 'web', project: 'p', name: 'acme/web', path: '/tmp/web' }], runs: [], inbox: [], lessons: [], schedules: [], journal: [], posts: [],
  tasks: [
    task('ready', 'p', 'ready', 2),
    task('failed', 'o', 'failed', 3, { error: '\nDocker est arrêté.\nDétail' }),
    task('workflow', 'p', 'ready', 1, { automatic: { stage: 'blocked' } }),
    task('done', 'p', 'ready', 4, { publication: { state: 'done' } }),
    task('merged', 'p', 'ready', -20, { patches: [{ id: 'web' }], outcomes: { web: { state: 'merged', date: at(5) } } }),
    task('old', 'p', 'failed', -1), task('working', 'p', 'building', 2), task('canceled', 'p', 'canceled', 2),
    task('secret', 'p', 'failed', 2, { confidential: true }), task('demo', 'x', 'failed', 2), task('module', 'c', 'failed', 2),
  ] };
}

test('a visit survives reloads and ends after thirty minutes without activity', () => {
  const first = nextVisit(null, since);
  assert.deepEqual(first, { since: null, seen: since });
  const reload = nextVisit(first, since + 5 * MINUTE);
  assert.equal(reload.since, null);
  const morning = nextVisit(reload, since + 600 * MINUTE);
  assert.equal(morning.since, since + 5 * MINUTE);
  assert.equal(nextVisit(morning, since + 620 * MINUTE).since, morning.since);
});

test('an unreadable or blocked storage never breaks the page', () => {
  assert.equal(recordVisit({ getItem: () => '{oops', setItem() {} }, since), null);
  assert.equal(recordVisit({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } }, since), null);
});

test('the recap counts each item once, in its current state, without private or idle work', () => {
  const entries = recapEntries(state(), since, taskState, ['Workflow bloqué', 'Échec']);
  assert.deepEqual(entries.map(entry => [entry.id, entry.kind]),
    [['merged', 'delivered'], ['done', 'delivered'], ['failed', 'blocked'], ['ready', 'ready'], ['workflow', 'blocked']]);
  // An objective replaces the mission that reached it.
  const reached = state();
  reached.runs.push({ id: 'goal', project: 'p', title: 'Objectif', status: 'done', date: at(-60), objective: { task: 'merged', completedAt: at(6) } });
  const ids = recapEntries(reached, since, taskState, []).map(entry => entry.id);
  assert.equal(ids[0], 'goal');
  assert.equal(ids.includes('merged'), false);
});

test('the home page shows the recap, why a mission stopped and why another waits', async () => {
  const project = state().projects[0];
  Object.assign(view, { state: state(), project, page: 'overview', since });
  view.state.tasks.push(task('here', 'p', 'failed', 1, { error: '<b>Tests</b> en échec' }),
    task('quota', 'p', 'queued', 1, { waiting: { engine: 'claude', until: at(9) } }));
  const page = await renderPage('overview');
  assert.match(page, /Depuis ta dernière visite[\s\S]*missions à débloquer/);
  assert.match(page, /href="#mission\/o\/failed"/);
  assert.match(page, /&lt;b&gt;Tests&lt;\/b&gt; en échec/);
  assert.match(page, /data-action="task-retry"[^>]*data-id="here"|data-id="here"[^>]*data-action="task-retry"/);
  assert.match(page, /Quota Claude Code atteint/);
  assert.doesNotMatch(page, /href="#mission\/p\/secret"/);
  view.since = since + 24 * 60 * MINUTE;
  assert.match(await renderPage('overview'), /Rien de nouveau depuis ta dernière visite/);
  view.since = null;
  assert.doesNotMatch(await renderPage('overview'), /dernière visite/);
});

test('an empty project offers the first mission rather than zero counters', async () => {
  const empty = { ...state(), tasks: [] };
  Object.assign(view, { state: empty, project: empty.projects[0], page: 'overview', since });
  const page = await renderPage('overview');
  assert.match(page, /id="ask-form"/);
  assert.doesNotMatch(page, /lane-count/);
});

test('the home page keeps the five latest deliveries and links to the others', async () => {
  const busy = { ...state(), tasks: Array.from({ length: 8 }, (_, i) => task('d' + i, 'p', 'ready', i, { publication: { state: 'done' } })) };
  Object.assign(view, { state: busy, project: busy.projects[0], page: 'overview', since: null });
  const page = await renderPage('overview');
  assert.equal((page.match(/data-action="task-detail"/g) || []).length, 5);
  assert.match(page, /Mission d7/);
  assert.doesNotMatch(page, /Mission d2/);
  assert.match(page, /href="#work"[^>]*>Tout voir dans Travaux/);
});
