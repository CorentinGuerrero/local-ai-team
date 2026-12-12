import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { openStateStore } from '../core/storage.mjs';

test('a mission with an open PR resumes after a restart and keeps its review actions after an interrupted pass', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-resume-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repo = join(dir, 'web');
  await mkdir(repo);
  execFileSync('git', ['-C', repo, 'init', '-qb', 'main']);
  await writeFile(join(repo, 'README.md'), '# Web\n');
  execFileSync('git', ['-C', repo, '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', 'commit', '-qam', 'init', '--allow-empty']);
  const sha = 'a'.repeat(40);
  const patch = { id: 'r', name: 'acme/web', sha, base: 'b'.repeat(40), origin: 'acme/web', branch: 'main', path: join(dir, 'revision'), diff: '', files: ['README.md'] };
  const publication = { early: true, state: 'done', draft: false, sha, links: { r: 'https://github.com/acme/web/pull/12' }, branch: 'atelier/x/aaaaaaaaaaaa' };
  const feedback = { verdict: 'ready', review: 'Prête, deux remarques.', remarksByLine: [{ path: 'runner.mjs', line: 267, body: 'Ajouter --allowedTools.' }],
    suggestions: ['Documenter le mode de test local.'], tests: [{ repo: 'acme/web', sha, state: 'passed', command: 'npm test' }] };
  const base = { project: 'p', kind: 'code', title: '#6 · Mode natif', developer: 'dev', reviewer: 'lead', repos: ['r'], patches: [patch], publication,
    automatic: { mode: 'draft', policy: 'policy', stage: 'started' }, attempt: 2, events: [], date: new Date().toISOString(), order: 1 };
  // One mission was interrupted during its suggestions pass, the other already failed with its review cleared.
  await mkdir(join(dir, 'data'));
  const store = openStateStore(join(dir, 'data'));
  store.save({ projects: [{ id: 'p', name: 'Web' }], repos: [{ id: 'r', project: 'p', name: 'acme/web', path: repo }],
    agents: [{ id: 'dev', project: 'p', name: 'Dev', cli: 'claude' }, { id: 'lead', project: 'p', name: 'Lead', cli: 'claude' }],
    schedules: [], runs: [], inbox: [], journal: [], lessons: [],
    tasks: [{ ...base, id: 'interrupted', status: 'building', review: null, tests: [], feedback },
      { ...base, id: 'stuck', status: 'failed', error: 'Mission interrompue par l’arrêt du service.', review: null, tests: [], feedback }] });
  store.close();

  // No real model or GitHub call: the CLIs the resumed missions may reach fail at once.
  const bin = join(dir, 'bin');
  await mkdir(bin);
  for (const name of ['claude', 'codex', 'copilot', 'gh', 'docker', 'podman']) await writeFile(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  process.env.PATH = bin + ':' + process.env.PATH;
  process.env.LOCAL_AI_TEAM_DATA_DIR = join(dir, 'data');
  const { server } = await import('../server.mjs');
  const request = (url, payload) => new Promise(done => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url,
      headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' } });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, JSON.parse(body)]); } });
  });
  const tasks = async () => Object.fromEntries((await request('/api/state'))[1].tasks.map(task => [task.id, task]));

  const resumed = (await tasks()).interrupted;
  assert.deepEqual([resumed.status, resumed.error, resumed.automatic.detail], ['queued', null, 'Mission reprise après le redémarrage du service.']);

  // The review and tests cleared by the interrupted pass come back from the feedback.
  const [status, body] = await request('/api/action', { project: 'p', action: 'taskRequestReview', id: 'stuck' });
  assert.equal(status, 200, JSON.stringify(body));
  const detail = async id => (await request('/api/task?project=p&id=' + id))[1];
  const requested = await detail('stuck');
  // The mission starts its review right away, so check what the request recorded rather than its current step.
  assert.equal(requested.manualPull, true);
  assert.equal(requested.reviewRequests, 1);
  assert.deepEqual(requested.tests.map(test => test.sha), [sha]);
  assert.ok(requested.events.some(event => event.label === 'Revue redemandée'));
  // Both resumed missions fail fast without real CLIs; wait for them before the data directory is removed.
  for (let tries = 0; tries < 200; tries++) {
    const current = await tasks();
    if (['interrupted', 'stuck'].every(id => current[id].status === 'failed')) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
});

test('sending the last review back to the developer works after it was cleared from the mission', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-address-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { createMissions } = await import('../dev/missions.mjs');
  let state = { projects: [{ id: 'p' }], repos: [{ id: 'r', project: 'p', name: 'acme/web', path: dir }],
    agents: [{ id: 'dev', project: 'p', cli: 'codex' }, { id: 'lead', project: 'p', cli: 'claude' }], tasks: [], runs: [], inbox: [] };
  const missions = createMissions({ getState: () => state, commit(update) { const next = structuredClone(state); update(next); state = next; },
    belongs: (items, id, project) => items.find(item => item.id === id && item.project === project), now: () => new Date().toISOString(),
    clean: value => String(value ?? ''), required: value => value, modelName: value => value || '', scopedRepos: () => state.repos,
    activeTask: task => ['queued', 'building', 'testing', 'reviewing'].includes(task.status), issueVersion: () => 'v', nextQueueOrder: () => 1,
    drainQueue() {}, taskUpdate() {}, journalEntry() {}, releaseRevisions() {}, missionDir: dir, revisionsDir: dir, intakeDir: dir, testDir: dir });
  const sha = 'c'.repeat(40);
  state.tasks.push({ id: 't', project: 'p', kind: 'code', title: 'Mission', developer: 'dev', reviewer: 'lead', repos: ['r'], status: 'failed', attempt: 2, events: [],
    patches: [{ id: 'r', name: 'acme/web', sha, diff: 'diff' }], publication: { early: true, state: 'done', sha, links: { r: 'https://github.com/acme/web/pull/12' } },
    review: null, tests: [], feedback: { verdict: 'ready', review: 'Prête.', remarksByLine: [{ path: 'a.js', line: 3, body: 'Nommer.' }], suggestions: ['Documenter.'], tests: [] } });
  assert.equal(missions.addressReview({ id: 'p' }, state.tasks[0]), 't');
  const task = state.tasks[0];
  assert.deepEqual([task.status, task.manualPull, task.feedback.verdict, task.feedback.review, task.feedback.suggestions, task.feedback.remarksByLine[0].body],
    ['queued', true, 'ready', 'Prête.', ['Documenter.'], 'Nommer.']);
});
