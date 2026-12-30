import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { chromium } from 'playwright';
import { live } from '../support/live.mjs';

// The path of README.md, button by button, with a fake engine: a label renamed in the app fails here.
test('the first mission of the README goes from an empty install to the commit in the repository', { timeout: 120_000 }, async t => {
  const bin = await mkdtemp(join(tmpdir(), 'lat-first-'));
  const exercise = execFileSync(process.execPath, ['scripts/exercise.mjs'], { encoding: 'utf8' });
  const repo = /Dépôt d’exercice : (.+)/.exec(exercise)[1];
  t.after(() => Promise.all([bin, repo].map(path => rm(path, { recursive: true, force: true }))));
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
if (process.argv.includes('--version')) { console.log('2.0.0 (Claude Code)'); process.exit(0); }
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const log = new URL('steps', import.meta.url);
const say = (step, value) => { appendFileSync(log, step + '\\n'); console.log(typeof value === 'string' ? value : JSON.stringify(value)); };
if (prompt.includes('Réponds simplement OK')) say('check', 'OK');
else if (prompt.startsWith('Tu relis')) say('review', { verdict: 'ready', comment: 'Le planning vide est couvert.', comments: [], suggestions: [], blockers: [], lessons: [] });
else if (prompt.includes('Une seule action JSON') || prompt.includes('ta dernière action')) {
  const done = readFileSync(log, 'utf8').split('\\n').filter(step => step === 'develop').length;
  const repo = /"dépôts":\\s*\\[\\s*\\{\\s*"id":\\s*"([^"]+)"/.exec(prompt)?.[1];
  const id = repo || readFileSync(new URL('id', import.meta.url), 'utf8');
  if (repo) writeFileSync(new URL('id', import.meta.url), repo);
  say('develop', [{ tool: 'read', repo: id, path: 'planning.mjs', line: 1 },
    { tool: 'edit', repo: id, path: 'planning.mjs', before: 'return seances[0];', after: "return seances[0] ?? 'Jour de repos';" }][done] || { tool: 'finish', summary: 'Le planning vide affiche « Jour de repos ».', lessons: [] });
} else say('plan', 'Renvoyer « Jour de repos » dans planning.mjs quand la liste est vide.');
`);
  await chmod(join(bin, 'claude'), 0o700);
  const { origin } = await live(t, { PATH: bin + delimiter + process.env.PATH, LOCAL_AI_TEAM_NOTIFY: 'off' });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const click = name => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();

  await page.goto(origin);
  await click('Passer');
  await click('Créer mon projet');
  const form = page.locator('#action-form');
  await form.locator('[name=name]').fill('Planning');
  assert.match(await form.innerText(), /Dossier Git existant/);
  await form.locator('[name=sourcePath]').fill(repo);
  await form.locator('[type=submit]').click();
  await click('Préparer le projet');
  await form.locator('[name=cli]').selectOption('claude');
  assert.equal(await form.locator('[name=command]').inputValue(), 'node --test');
  assert.match(await form.innerText(), /Sur cette machine/);
  await form.locator('[name=testMode]').selectOption('local');
  await form.locator('[type=submit]').click();
  await page.locator('#ask-text').fill('Afficher « Jour de repos » quand le planning est vide');
  await click('Envoyer');
  await click('Lancer le développement');
  await click('Intégrer dans le dépôt');
  await form.locator('[name=approved]').check();
  await form.locator('[type=submit]').click();
  for (let tries = 0; tries < 200 && !(await readFile(join(repo, 'planning.mjs'), 'utf8')).includes('Jour de repos'); tries++) await page.waitForTimeout(50);

  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  execFileSync(process.execPath, ['--test'], { cwd: repo, env });
  assert.equal(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' }), '');
  assert.deepEqual((await readFile(join(bin, 'steps'), 'utf8')).trim().split('\n'), ['check', 'plan', 'develop', 'develop', 'develop', 'review']);
  assert.deepEqual(errors, []);
});
