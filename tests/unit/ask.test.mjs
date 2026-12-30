import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askActions, classifyRequest, defaultTeam, requestRepo, requestTitle } from '../../dist/apps/worker/src/actions/ask.js';
import { setupActions } from '../../dist/apps/worker/src/actions/setup.js';
import { agentsActions } from '../../dist/apps/worker/src/actions/agents.js';
import { escalatedTimeout, nextTimeoutBoost, resolveDevelopment } from '../../dist/packages/development/development.js';

test('a request is routed to a pull request review, an issue mission, a discussion or an objective', () => {
  const cases = [
    ['Relis https://github.com/acme/web/pull/42 stp', { kind: 'pull', number: '42', origin: 'acme/web' }],
    ['https://github.com/acme/web/issues/7', { kind: 'issue', number: '7', origin: 'acme/web' }],
    ['Peux-tu relire la PR 12 ?', { kind: 'pull', number: '12', origin: '' }],
    ['#31 en priorité', { kind: 'issue', number: '31', origin: '' }],
    ['Traite l’issue #8', { kind: 'issue', number: '8', origin: '' }],
    ['Pourquoi les tests sont lents', { kind: 'question' }],
    ['Qu’est-ce qui bloque la release', { kind: 'question' }],
    ['Le planning vide affiche une erreur, tu sais pourquoi ?', { kind: 'question' }],
    ['Crée une issue pour revoir l’UX du front', { kind: 'question' }],
    ['cree moi deux petites issues sur le cache', { kind: 'question' }],
    ['Rédige les issues GitHub du lot 2', { kind: 'question' }],
    ['Afficher « Jour de repos » quand le planning est vide', { kind: 'objective' }],
    ['Quelque chose à corriger dans le README', { kind: 'objective' }],
  ];
  for (const [text, expected] of cases) assert.deepEqual(classifyRequest(text), expected, text);
  // The person can force the path, and outside Dev every request is a discussion.
  assert.deepEqual(classifyRequest('Pourquoi pas un mode sombre', { intent: 'objective' }), { kind: 'objective' });
  assert.deepEqual(classifyRequest('#12', { intent: 'objective' }), { kind: 'issue', number: '12', origin: '' });
  assert.deepEqual(classifyRequest('Finir ce que l’issue 12 a commencé', { intent: 'objective' }), { kind: 'objective' });
  assert.deepEqual(classifyRequest('Ajoute un mode sombre', { intent: 'question' }), { kind: 'question' });
  assert.deepEqual(classifyRequest('#12', { dev: false }), { kind: 'question' });
});

test('the title, the team and the repository of a request are chosen like the forms do', () => {
  assert.equal(requestTitle('Afficher le planning\nAvec les détails'), 'Afficher le planning');
  assert.equal(requestTitle('#31 · Corriger le cache'), 'Corriger le cache');
  const long = requestTitle('Réécrire '.repeat(30));
  assert.ok(long.length <= 101 && long.endsWith('…'), long);
  const agents = [{ id: 'tl', role: 'Tech Lead' }, { id: 'pm', role: 'Product Manager' }, { id: 'dev', role: 'Développeur' }];
  assert.deepEqual(Object.fromEntries(Object.entries(defaultTeam(agents)).map(([key, agent]) => [key, agent.id])), { planner: 'pm', developer: 'dev', reviewer: 'tl' });
  const pair = defaultTeam([{ id: 'a', role: 'Développeuse' }, { id: 'b', role: 'Relectrice' }]);
  assert.deepEqual([pair.planner.id, pair.developer.id, pair.reviewer.id], ['b', 'a', 'b']);
  const repos = [{ id: 'web', name: 'acme/web' }, { id: 'api', name: 'acme/api' }];
  assert.equal(requestRepo(repos, 'Ajouter un cache dans api').id, 'api');
  assert.equal(requestRepo(repos, 'Ajouter un cache').id, 'web');
  assert.equal(requestRepo(repos, '', 'acme/api').id, 'api');
  assert.equal(requestRepo([{ id: 'local', name: 'api' }], '', 'acme/api').id, 'local');
  assert.equal(requestRepo(repos, '', 'other/site'), undefined);
});

test('the request box launches the action the person would have chosen, with the project policy', async () => {
  const project = { id: 'p', modules: ['dev'], objectiveMode: 'draft' };
  const repos = [{ id: 'web', name: 'acme/web', path: '/tmp/web', project: 'p' }, { id: 'api', name: 'acme/api', path: '/tmp/api', project: 'p' }];
  const state = { agents: [{ id: 'pm', project: 'p', role: 'Product Manager' }, { id: 'dev', project: 'p', role: 'Développeur' }, { id: 'tl', project: 'p', role: 'Tech Lead' }] };
  const calls = [];
  const handler = name => async ({ input, agent, reply }) => { calls.push({ name, agent: agent?.id, input }); reply(200, { id: name + '-1' }); };
  const actions = askActions({ required: (value, label) => { if (!value?.trim()) throw new Error(label + ' est requis.'); return value.trim(); },
    getState: () => state, scopedRepos: () => repos, belongs: (list, id) => list.find(item => item.id === id),
    handlers: () => Object.fromEntries(['discussionSend', 'objective', 'task', 'taskIssue'].map(name => [name, handler(name)])) });
  const ask = async (text, intent) => {
    let body;
    await actions.ask({ input: { text, intent }, project, projectId: 'p', reply: (status, value) => { body = value; } });
    return body;
  };
  assert.deepEqual(await ask('Ajouter un cache dans api'), { kind: 'objective', id: 'objective-1' });
  assert.deepEqual(calls.at(-1), { name: 'objective', agent: 'pm', input: { action: 'objective', title: 'Ajouter un cache dans api',
    instructions: 'Ajouter un cache dans api', repo: 'api', developer: 'dev', reviewer: 'tl', mode: 'draft' } });
  assert.deepEqual(await ask('Comment marche le cache ?'), { kind: 'discussion', id: 'discussionSend-1' });
  assert.deepEqual(calls.at(-1), { name: 'discussionSend', agent: 'pm', input: { action: 'discussionSend', message: 'Comment marche le cache ?', repo: 'web' } });
  assert.deepEqual(await ask('https://github.com/acme/api/pull/9'), { kind: 'mission', id: 'task-1' });
  assert.deepEqual(calls.at(-1).input, { action: 'task', kind: 'pull', repo: 'api', number: '9', reviewer: 'tl' });
  // The policy of this project asks for the whole team, unless the person chooses otherwise.
  assert.deepEqual(await ask('#4'), { kind: 'mission', id: 'taskIssue-1' });
  assert.deepEqual(calls.at(-1).input, { action: 'taskIssue', repo: 'web', number: '4', developer: 'dev', reviewer: 'tl' });
  await assert.rejects(ask('https://github.com/other/site/issues/3'), /Aucun dépôt du projet ne correspond/);
  await assert.rejects(ask('  '), /Ta demande est requis/);
  // By default, one agent develops; the team works when it is asked for.
  project.objectiveMode = 'manual';
  assert.deepEqual(await ask('Ajouter un cache dans api'), { kind: 'mission', id: 'task-1' });
  assert.deepEqual(calls.at(-1).input, { action: 'task', kind: 'code', developer: 'dev', direct: 'on', title: 'Ajouter un cache dans api', instructions: 'Ajouter un cache dans api', 'repo:api': 'on' });
  await ask('#4');
  assert.deepEqual(calls.at(-1).input, { action: 'taskIssue', repo: 'web', number: '4', developer: 'dev', direct: 'on' });
  assert.deepEqual(await ask('Ajouter un cache', 'objective'), { kind: 'objective', id: 'objective-1' });
  assert.equal(calls.at(-1).input.mode, 'manual');
  await ask('#4', 'objective');
  assert.deepEqual(calls.at(-1).input, { action: 'taskIssue', repo: 'web', number: '4', developer: 'dev', reviewer: 'tl' });
  assert.deepEqual(await ask('https://github.com/acme/api/pull/9'), { kind: 'mission', id: 'task-1' });
  assert.equal(calls.at(-1).input.kind, 'pull');
  // Without a reviewer distinct from the developer, the team points to the setup, and one agent can still develop.
  state.agents = [{ id: 'solo', project: 'p', role: 'Développeur' }];
  await assert.rejects(ask('Ajouter un cache', 'objective'), /Préparer le projet/);
  assert.deepEqual(await ask('Ajouter un cache'), { kind: 'mission', id: 'task-1' });
  assert.deepEqual(await ask('Que fait ce dépôt ?'), { kind: 'discussion', id: 'discussionSend-1' });
});

test('the setup prepares the team and saves the tests read from the repository in one step', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'lat-setup-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-q');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    'commit', '--no-gpg-sign', '--allow-empty', '-m', 'Initial');
  const state = { agents: [], repos: [{ id: 'web', project: 'p', name: 'web', path: repo, created: true }] };
  const done = [];
  const actions = setupActions({ getState: () => state, belongs: (list, id) => list.find(item => item.id === id),
    diagnostics: async () => ['Git · disponible', 'Claude Code · à vérifier.', 'Codex · disponible', 'Ollama · disponible'],
    detectTests: async (path, sha, { trusted }) => ({ mode: trusted ? 'local' : 'container', command: 'npm test', detected: 'package.json', sha }),
    prepareTeam: async ({ input, reply }) => { done.push(['team', input.cli]); reply(200, { added: 2 }); },
    repoTest: ({ id, input }) => { done.push(['tests', id, input.mode, input.command]); } });
  let body;
  await actions.setupSuggestion({ projectId: 'p', reply: (status, value) => { body = value; } });
  assert.deepEqual(body.available, ['codex', 'ollama']);
  assert.deepEqual(body.repo, { id: 'web', name: 'web' });
  assert.equal(body.test.mode, 'local');
  assert.match(body.test.sha, /^[0-9a-f]{40}$/);
  await actions.setupProject({ input: { cli: 'codex', testRepo: 'web', testMode: 'local', command: 'npm test' }, projectId: 'p', reply: (status, value) => { body = value; } });
  assert.deepEqual(done, [['team', 'codex'], ['tests', 'web', 'local', 'npm test']]);
  assert.deepEqual(body, { added: 2, repo: 'web' });
  // A configured repository keeps its tests in the suggestion, and an empty command leaves them alone.
  state.repos[0].test = { mode: 'container', image: 'node:22-alpine', command: 'npm run test:ci' };
  await actions.setupSuggestion({ projectId: 'p', reply: (status, value) => { body = value; } });
  assert.deepEqual(body.test, { mode: 'container', image: 'node:22-alpine', command: 'npm run test:ci', configured: true });
  await actions.setupProject({ input: { testRepo: 'web', testMode: 'local', command: ' ' }, projectId: 'p', reply: () => {} });
  assert.equal(done.length, 2);
});

test('the development mode is chosen by the service in auto, and older agents keep their flags', () => {
  assert.deepEqual(resolveDevelopment({ cli: 'codex', developmentMode: 'auto', agenticDevelopment: true }, 1), { cli: 'codex', developmentMode: 'auto', workspaceDevelopment: true, agenticDevelopment: false });
  assert.deepEqual(resolveDevelopment({ cli: 'codex', developmentMode: 'auto' }, 2), { cli: 'codex', developmentMode: 'auto', workspaceDevelopment: false, agenticDevelopment: true });
  // Claude Code's native mode, whose isolation is weaker, is never chosen for the person.
  assert.equal(resolveDevelopment({ cli: 'claude', developmentMode: 'auto' }, 1).workspaceDevelopment, false);
  assert.equal(resolveDevelopment({ cli: 'claude', developmentMode: 'workspace' }, 1).workspaceDevelopment, true);
  assert.deepEqual(resolveDevelopment({ cli: 'ollama', developmentMode: 'files' }, 1), { cli: 'ollama', developmentMode: 'files', workspaceDevelopment: false, agenticDevelopment: false });
  const legacy = { cli: 'claude', workspaceDevelopment: true };
  assert.equal(resolveDevelopment(legacy, 1), legacy);
  assert.deepEqual(escalatedTimeout({ cli: 'codex' }, 2), { cli: 'codex', timeoutMinutes: 10 });
  assert.deepEqual(escalatedTimeout({ cli: 'codex', timeoutMinutes: 15 }, 8), { cli: 'codex', timeoutMinutes: 60 });
  assert.deepEqual(escalatedTimeout({ cli: 'codex', timeoutMinutes: 15 }, undefined), { cli: 'codex', timeoutMinutes: 15 });
  assert.equal(nextTimeoutBoost({ error: 'Le CLI a dépassé le délai de 5 min. Augmente le délai de l’agent ou découpe la mission.' }), 2);
  assert.equal(nextTimeoutBoost({ error: 'Délai dépassé pour codex.', timeoutBoost: 2 }), 4);
  assert.equal(nextTimeoutBoost({ error: 'Ollama local indisponible ou délai dépassé.', timeoutBoost: 8 }), 12);
  // Another failure keeps the boost already earned; a first run has none.
  assert.equal(nextTimeoutBoost({ error: 'Les tests échouent.', timeoutBoost: 4 }), 4);
  assert.equal(nextTimeoutBoost(undefined), undefined);
});

test('an agent saved with a development mode drops its former flags', () => {
  const state = { agents: [{ id: 'a', project: 'p', name: 'Dev', role: 'Développeur', cli: 'codex', workspaceDevelopment: true, agenticDevelopment: true }] };
  const actions = agentsActions({ clean: value => value || '', required: value => value, modelName: value => value,
    commit: update => update(state), belongs: (list, id) => list.find(item => item.id === id), getState: () => state,
    agentModels: { codex: [], claude: [], copilot: [], ollama: [] } });
  const save = input => actions.agent({ input: { name: 'Dev', role: 'Développeur', model: 'fixture', ...input }, project: { id: 'p', modules: ['dev'] }, projectId: 'p', id: 'a' });
  save({ cli: 'codex', developmentMode: 'auto' });
  assert.equal(state.agents[0].developmentMode, 'auto');
  assert.ok(!('workspaceDevelopment' in state.agents[0]) && !('agenticDevelopment' in state.agents[0]));
  assert.throws(() => save({ cli: 'ollama', developmentMode: 'workspace' }), /réservée à Codex et Claude Code/);
  assert.throws(() => save({ cli: 'codex', developmentMode: 'fast' }), /inconnu/);
});
