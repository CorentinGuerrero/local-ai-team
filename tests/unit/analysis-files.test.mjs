import { renderNodes } from '../support/web.mjs';
import { localRequest } from '../support/http.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { filesPanel } from '../../dist/apps/web/src/ui.js';
import { analysisFiles, contentBudget } from '../../dist/packages/development/evidence.js';
import { runAnalysis } from '../../dist/packages/agents/runner.js';

async function fixture(dir, name, files) {
  const repo = join(dir, name);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  await mkdir(repo);
  git('init', '-qb', 'main');
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(repo, path, '..'), { recursive: true });
    await writeFile(join(repo, path), content);
  }
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
  return repo;
}

const data = prompt => JSON.parse(prompt.split('\n\n').at(-1));
const isSelection = prompt => prompt.startsWith('Sélectionne les fichiers');

test('analyses and objective plans read bounded files chosen by the agent', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-files-'));
  const originalPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.LOCAL_AI_TEAM_DATA_DIR = join(dir, 'data');
  const repo = await fixture(dir, 'repo', {
    'README.md': '# Titre\n' + 'documentation\n'.repeat(2000),
    'CONTRIBUTING.md': 'Contribuer',
    '.github/workflows/ci.yml': 'name: ci\n',
    'src/service.js': 'export const answer = 42;\n',
    'src/large.js': '// début\n' + 'const value = 1;\n'.repeat(20_000),
    'secrets.json': 'VALEUR_SECRETE',
  });
  await writeFile(join(repo, 'untracked.js'), 'NON_SUIVI');
  let invalid = false;
  const prompts = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { prompt, format } = JSON.parse(options.body);
    prompts.push(prompt);
    if (isSelection(prompt)) {
      const [listing] = data(prompt).repositories;
      const files = ['src/service.js', 'src/large.js', 'secrets.json', 'untracked.js', '../outside', 'invented.js']
        .map(path => ({ repo: listing.repo, path }));
      return Response.json({ response: invalid ? 'pas du JSON' : JSON.stringify({ files }) });
    }
    return Response.json({ response: JSON.stringify(format.required.includes('plan') ? { plan: '1. Tester', question: '' }
      : { summary: 'Synthèse.', proposals: [], lessons: [] }) });
  });
  const { app } = await import('../support/api.mjs');
  const request = localRequest(app);
  const { id: project } = (await request('/api/action', { action: 'project', name: 'Fichiers' }))[1];
  const act = async fields => {
    const [status, body] = await request('/api/action', { project, ...fields });
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  const state = async () => (await request('/api/state'))[1];
  async function settled(id, expected) {
    for (let index = 0; index < 200; index++) {
      const run = (await state()).runs.find(item => item.id === id);
      if (expected(run)) return run;
      assert.notEqual(run?.status, 'failed', run?.error);
      await delay(20);
    }
    assert.fail('L’analyse ne se termine pas');
  }
  const done = id => settled(id, run => run?.status === 'done');

  await act({ action: 'repo', name: 'fixture', path: repo });
  await act({ action: 'agent', name: 'PM', role: 'Product Manager', cli: 'ollama', model: 'fixture' });
  const agent = (await state()).agents[0].id;
  const manual = await done((await act({ action: 'run', title: 'Analyser le service', agent })).id);
  const sent = prompts.at(-1);
  const [context] = data(sent).repositories;
  assert.equal(context.selectedFiles.find(file => file.path === 'src/service.js').content, 'export const answer = 42;\n');
  const large = context.selectedFiles.find(file => file.path === 'src/large.js');
  assert.equal(large.truncated, true);
  assert.match(large.content, /^\/\/ début[\s\S]*extrait tronqué/);
  assert.deepEqual(context.docs.map(([path]) => path).sort(), ['.github/workflows/ci.yml', 'CONTRIBUTING.md', 'README.md']);
  assert.match(context.docs.find(([path]) => path === 'README.md')[1], /^# Titre/);
  assert.doesNotMatch(sent, /VALEUR_SECRETE|NON_SUIVI/);
  assert.match(sent, /au moins un fichier dont tu as reçu le contenu/);
  const [report] = manual.files;
  assert.ok(report.read.includes('src/service.js'));
  assert.ok(report.truncated.includes('src/large.js'));
  assert.deepEqual(report.excluded.map(file => file.path), ['secrets.json', 'untracked.js', '../outside', 'invented.js']);

  invalid = true;
  const fallback = await done((await act({ action: 'run', title: 'Sélection invalide', agent })).id);
  assert.equal(fallback.files[0].selectionFailed, true);
  assert.ok(data(prompts.at(-1)).repositories[0].docs.length);
  invalid = false;

  await act({ action: 'schedule', agent, title: 'Planifiée', day: 'daily', time: '09:00' });
  const scheduled = await done((await act({ action: 'scheduleNow', id: (await state()).schedules[0].id })).id);
  assert.ok(scheduled.files[0].read.includes('src/service.js'));

  await act({ action: 'agent', name: 'Dev', role: 'Développeur', cli: 'ollama', model: 'fixture' });
  const developer = (await state()).agents.find(item => item.name === 'Dev').id;
  const objective = await done((await act({ action: 'objective', title: 'Objectif', instructions: 'Améliorer le service.',
    repo: (await state()).repos[0].id, developer, reviewer: agent, agent, mode: 'manual' })).id);
  assert.ok(objective.files[0].read.includes('src/service.js'));

  // A quota reached while selecting leaves the analysis queued.
  await writeFile(join(dir, 'claude'), '#!/bin/sh\ncat > /dev/null\necho "You\'ve hit your usage limit · resets 3pm" >&2\nexit 1\n', { mode: 0o700 });
  process.env.PATH = dir + delimiter + originalPath;
  await act({ action: 'agent', name: 'Quota', role: 'Product Manager', cli: 'claude' });
  const limited = (await state()).agents.find(item => item.name === 'Quota').id;
  const waiting = await settled((await act({ action: 'run', title: 'En attente', agent: limited })).id, run => Boolean(run?.waiting));
  assert.equal(waiting.status, 'queued');
});

test('the content budget holds across twelve repositories', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-budget-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repos = [];
  for (let index = 0; index < 12; index++) {
    const path = await fixture(dir, 'repo' + index, { 'README.md': 'r'.repeat(40_000), 'main.js': 'm'.repeat(40_000) });
    repos.push({ id: 'repo' + index, name: 'repo' + index, path });
  }
  let sent;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { prompt } = JSON.parse(options.body);
    if (isSelection(prompt)) return Response.json({ response: JSON.stringify({ files: repos.map(repo => ({ repo: repo.id, path: 'main.js' })) }) });
    sent = data(prompt).repositories;
    return Response.json({ response: JSON.stringify({ summary: 'Synthèse.', proposals: [], lessons: [] }) });
  });
  await runAnalysis({ agent: { cli: 'ollama', model: 'fixture' }, project: { name: 'Budget' }, repos, memory: {}, prior: [], title: 'Budget', instructions: '' });
  const lengths = sent.flatMap(repo => [...repo.docs.map(([, content]) => content.length), ...repo.selectedFiles.map(file => file.content.length)]);
  assert.equal(lengths.length, 24);
  assert.ok(lengths.reduce((total, length) => total + length, 0) <= contentBudget);
});

test('the analysis page lists read, truncated and excluded files', async () => {
  const html = await renderNodes(filesPanel([
    { repository: 'web', read: ['lu.js'], truncated: ['coupe.js'], excluded: [{ path: 'non.js', reason: 'budget atteint' }] }]));
  assert.match(html, /Lus[\s\S]*lu\.js[\s\S]*Tronqués[\s\S]*coupe\.js[\s\S]*Écartés[\s\S]*non\.js · budget atteint/);
});

test('a small repository is read whole, without paying for a choice', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-small-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const read = async (name, files) => {
    let asked = 0;
    const { context: [context] } = await analysisFiles({ repos: [{ id: 'r', name, path: await fixture(dir, name, files) }], contexts: [{}], mission: {},
      ask: async () => { asked++; return '{"files":[]}'; } });
    return { asked, files: context.selectedFiles.map(file => file.path).sort() };
  };
  assert.deepEqual(await read('small', { 'README.md': '# Petit', 'a.js': '1', 'package-lock.json': 'x'.repeat(90_000), 'secrets.json': 'non' }), { asked: 0, files: ['README.md', 'a.js'] });
  assert.equal((await read('heavy', { 'a.js': 'x'.repeat(30_000) })).asked, 1);
  assert.equal((await read('many', Object.fromEntries(Array.from({ length: 17 }, (_, index) => ['f' + index + '.js', '1'])))).asked, 1);
});
