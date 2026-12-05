import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { develop } from '../development.mjs';
import { agentSkills, chosenSkills, languagePitfalls, languageSheets, skillCatalog, skillPrompt } from '../skills.mjs';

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
  // The catalog sent to the browser carries no prompt text, and every sheet stays short.
  assert.ok(skillCatalog.every(skill => !('text' in skill)));
  assert.ok([...agentSkills, ...languageSheets].every(skill => skill.text.length < 1200 && !skill.text.includes('—')), 'Fiches courtes, sans tiret cadratin.');
});

test('the language pitfalls follow the changed files, and the correction sheet joins the development ones', () => {
  assert.deepEqual(languagePitfalls(['src/app.tsx', 'lib/util.mjs', 'api/views.py', 'README.md']).map(line => line.split(' : ')[0].trim()),
    ['- JavaScript et TypeScript', '- Python']);
  assert.deepEqual(languagePitfalls(['README.md', 'Dockerfile']), []);
  // Across a whole repository, only the languages with the most files are kept.
  assert.deepEqual(languagePitfalls(['a.py', 'b.py', 'c.go', 'd.js', 'e.js', 'f.py'], 2).map(line => line.split(' : ')[0].trim()),
    ['- Python', '- JavaScript et TypeScript']);
  const lead = { skills: ['pieges-du-langage'] };
  assert.match(skillPrompt(lead, 'review', { files: ['main.go'] }), /- Pièges du langage : .*\n  - Go : erreur ignorée avec _/);
  assert.doesNotMatch(skillPrompt(lead, 'review', { files: ['main.go'] }), /Python|Rust/);
  // Without code in a known language, the sheet is left out rather than announced empty.
  assert.equal(skillPrompt(lead, 'review', { files: ['README.md'] }), '');
  const developer = { skills: ['tests-et-cas-limites', 'correction-ciblee'] };
  assert.doesNotMatch(skillPrompt(developer, 'develop'), /Correction ciblée/);
  const both = skillPrompt(developer, ['develop', 'correction']);
  assert.equal(both.match(/Méthode à appliquer/g).length, 1);
  assert.match(both, /- Tests et cas limites : .*\n- Correction ciblée : /);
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
  const result = await develop(task, [repo], { cli: 'ollama', model: 'fixture', skills: ['tests-et-cas-limites', 'eviter-pieges-du-langage', 'securite'] });
  assert.deepEqual(result.changes.map(change => change.path).sort(), ['index.mjs', 'index.test.mjs']);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /Sélectionne aussi les fichiers de test à lire ou à créer/);
  assert.ok(prompts.every(prompt => prompt.includes('- Tests et cas limites : ')));
  assert.ok(prompts.every(prompt => !prompt.includes('Motifs de sécurité')), 'Une fiche de revue ne va pas au développement.');
  // The pitfalls follow the files read: none while choosing them, those of JavaScript when writing index.mjs.
  assert.doesNotMatch(prompts[0], /Pièges du langage/);
  assert.match(prompts[1], /- Pièges du langage : Évite en écrivant .*\n  - JavaScript et TypeScript : /);
  assert.doesNotMatch(prompts[1], /  - Python : /);

  assert.ok(prompts.every(prompt => !prompt.includes('Correction ciblée')));

  // Taken back after a review, the developer also receives the correction sheet, but not to choose files.
  prompts.length = 0;
  await develop(task, [repo], { cli: 'ollama', model: 'fixture', skills: ['tests-et-cas-limites', 'correction-ciblee'] }, { verdict: 'changes', review: 'Gérer la liste absente.' });
  assert.doesNotMatch(prompts[0], /Correction ciblée/);
  assert.match(prompts[1], /- Correction ciblée : Tu reprends une proposition/);

  prompts.length = 0;
  await develop(task, [repo], { cli: 'ollama', model: 'fixture' });
  assert.ok(prompts.every(prompt => !prompt.includes('Méthode à appliquer')));
});

test('the agent form saves the checked skills of a development team agent', async () => {
  const { agentsActions } = await import('../routes/agents.mjs');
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
