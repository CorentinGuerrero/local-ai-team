import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { develop } from '../../dist/packages/development/development.js';
import { agentSkills, chosenSkills, roleSkills, skillCatalog, skillPrompt } from '../../dist/packages/agents/skills.js';

test('skills are chosen from the catalog and added only at their step', () => {
  assert.deepEqual(chosenSkills({ 'skill:revue-sans-bruit': 'on', 'skill:securite': 'on', 'skill:inconnue': 'on', 'skill:erreurs-silencieuses': 'off' }),
    ['revue-sans-bruit', 'securite']);
  const lead = { skills: ['revue-sans-bruit', 'securite', 'tests-et-cas-limites'] };
  const review = skillPrompt(lead, 'review');
  assert.match(review, /^Méthode à appliquer :\n- Revue sans bruit : /);
  assert.match(review, /- Motifs de sécurité : /);
  assert.doesNotMatch(review, /Tests et cas limites/);
  assert.match(skillPrompt(lead, 'develop'), /Tests et cas limites/);
  assert.equal(skillPrompt({}, 'review'), '');
  assert.equal(skillPrompt({ skills: ['inconnue'] }, 'develop'), '');
  // Teams prepared for the user start with the skills of their role, like an agent added by hand.
  assert.deepEqual(roleSkills('Développeur'), ['tests-et-cas-limites']);
  assert.deepEqual(roleSkills('Tech Lead'), agentSkills.filter(skill => skill.step === 'review').map(skill => skill.id));
  assert.deepEqual(roleSkills('Product Manager'), []);
  // The catalog sent to the browser carries no prompt text, and every sheet stays short.
  assert.ok(skillCatalog.every(skill => !('text' in skill)));
  assert.ok(agentSkills.every(skill => skill.text.length < 1200 && !skill.text.includes('—')), 'Fiches courtes, sans tiret cadratin.');
});

test('a developer with a skill receives it when choosing files and when proposing the change', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-skills-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  await writeFile(join(dir, 'index.mjs'), 'export const total = items => items.length;\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
  const repo = { id: 'r', name: 'app', path: dir };
  const prompts = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { prompt } = JSON.parse(options.body);
    prompts.push(prompt);
    const answer = prompt.startsWith('Identifie')
      ? { files: [{ repo: 'r', path: 'index.mjs' }, { repo: 'r', path: 'index.test.mjs' }] }
      : { summary: 'Total et test', changes: [{ repo: 'r', path: 'index.mjs', content: 'export const total = items => items?.length ?? 0;\n' },
        { repo: 'r', path: 'index.test.mjs', content: 'import "./index.mjs";\n' }] };
    return Response.json({ response: JSON.stringify(answer) });
  });
  const task = { title: 'Gérer une liste absente', instructions: '' };
  const result = await develop(task, [repo], { cli: 'ollama', model: 'fixture', skills: ['tests-et-cas-limites', 'securite'] });
  assert.deepEqual(result.changes.map(change => change.path).sort(), ['index.mjs', 'index.test.mjs']);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /Sélectionne aussi les fichiers de test à lire ou à créer/);
  assert.ok(prompts.every(prompt => prompt.includes('- Tests et cas limites : ')));
  assert.ok(prompts.every(prompt => !prompt.includes('Motifs de sécurité')), 'Une fiche de revue ne va pas au développement.');

  prompts.length = 0;
  await develop(task, [repo], { cli: 'ollama', model: 'fixture' });
  assert.ok(prompts.every(prompt => !prompt.includes('Méthode à appliquer')));
});

test('the agent form saves the checked skills of a development team agent', async () => {
  const { agentsActions } = await import('../../dist/apps/worker/src/actions/agents.js');
  const state = { agents: [], projects: [{ id: 'project', name: 'Projet' }] };
  const actions = agentsActions({
    clean: value => value || '', required: value => value, modelName: value => value,
    commit: update => update(state), belongs: () => undefined, getState: () => state,
    agentModels: { codex: [], claude: [], copilot: [], ollama: [] },
  });
  actions.agent({ input: { cli: 'claude', name: 'Lou', role: 'Tech lead', model: 'sonnet', 'skill:revue-sans-bruit': 'on', 'skill:inventée': 'on' },
    projectId: 'project', project: state.projects[0] });
  assert.deepEqual(state.agents.at(-1).skills, ['revue-sans-bruit']);
});

test('older teams get the skills of their role in one step, without touching a choice already made', async () => {
  const { agentsActions } = await import('../../dist/apps/worker/src/actions/agents.js');
  let state = { agents: [{ id: 'dev', project: 'p', role: 'Développeur' }, { id: 'none', project: 'p', role: 'Tech Lead', skills: [] },
    { id: 'pm', project: 'p', role: 'Product Manager' }, { id: 'other', project: 'q', role: 'Développeur' }] };
  const { teamSkills } = agentsActions({ getState: () => state, commit(update) { const next = structuredClone(state); update(next); state = next; } });
  const run = () => { let body; teamSkills({ projectId: 'p', reply: (status, value) => { body = value; } }); return body.updated; };
  assert.equal(run(), 1);
  assert.deepEqual(state.agents.map(agent => agent.skills), [['tests-et-cas-limites'], [], undefined, undefined]);
  assert.equal(run(), 0);
});
