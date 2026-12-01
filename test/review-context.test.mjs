import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { develop, review } from '../development.mjs';
import { withUsage } from '../usage.mjs';
import { prepareRevision, repoBase } from '../git.mjs';
import { checkoutPull } from '../review-context.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-review-'));
  const repo = join(dir, 'repo');
  const originalPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  });
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  await Promise.all([mkdir(join(repo, 'src'), { recursive: true }), mkdir(join(dir, 'bin')), mkdir(join(dir, 'prompts')), mkdir(join(dir, 'args'))]);
  await writeFile(join(repo, 'src/price.js'), 'export const price = () => 1;\n// INCHANGE_DANS_LE_DIFF\n' + '// suite\n'.repeat(20));
  await writeFile(join(repo, 'src/cart.js'), "import { price } from './price.js';\nexport const total = () => price() + 1; // APPELANT\n");
  await writeFile(join(repo, 'src/priceless.js'), "import './priceless-data.js';\n");
  await writeFile(join(repo, 'package.json'), '{"scripts":{"check":"tsc"}}\n');
  await writeFile(join(repo, '.env'), 'APPELANT=SECRET_ENV\n');
  await symlink('.env', join(repo, 'lien'));
  git('init', '-q', '-b', 'main');
  git('add', '-f', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Base');
  const base = await repoBase({ id: 'web', name: 'Web', path: repo });
  const content = (await readFile(join(repo, 'src/price.js'), 'utf8')).replace('// suite\n'.repeat(20), '// suite\n'.repeat(20) + 'export const currency = "EUR";\n');
  const patches = await prepareRevision({ title: 'Devise' }, { bases: [base], changes: [{ repo: 'web', path: 'src/price.js', content }] }, join(dir, 'revisions'));
  // The reviewed commit is the proposal, whatever the working clone contains since.
  await writeFile(join(repo, 'src/cart.js'), 'COPIE_DE_TRAVAIL\n');
  await writeFile(join(dir, 'bin', 'claude'), `#!/bin/sh
count=$(ls '${dir}/prompts' | wc -l | tr -d ' ')
cat > '${dir}/prompts/'$count
printf '%s\\n' "$@" > '${dir}/args/'$count
if [ -f '${dir}/response-'$count ]; then cat '${dir}/response-'$count; else cat '${dir}/response-default'; fi
`, { mode: 0o700 });
  process.env.PATH = join(dir, 'bin') + delimiter + originalPath;
  return { dir, patches,
    respond: (name, value) => writeFile(join(dir, 'response-' + name), JSON.stringify(value)),
    calls: async () => (await readdir(join(dir, 'prompts'))).length,
    args: index => readFile(join(dir, 'args', String(index)), 'utf8'),
    prompt: async index => {
      const text = await readFile(join(dir, 'prompts', String(index)), 'utf8');
      return { text, data: JSON.parse(text.split('\n\n').at(-1)) };
    } };
}

const ready = { verdict: 'ready', comment: 'Correct.', comments: [], suggestions: [], lessons: [], requests: [] };
const explore = requests => ({ ...ready, verdict: 'explore', comment: '', requests });
const request = (tool, values) => ({ tool, repo: 'Web', path: '', query: '', line: 1, ...values });

test('a review starts from the tree and a wider diff at the reviewed commit', async t => {
  const { patches, respond, calls, prompt } = await fixture(t);
  await respond('default', ready);
  const result = await review({ title: 'Devise' }, { cli: 'claude' }, patches);
  assert.equal(await calls(), 1, 'une revue sans lecture garde un seul appel');
  const { data } = await prompt(0);
  const [repo] = data.dépôts;
  assert.ok(repo.arborescence.includes('src/cart.js'));
  const context = diff => diff.split('\n').filter(line => line.startsWith(' ')).length;
  assert.ok(context(data.modifications[0].diff) > context(patches[0].diff), 'le diff est élargi');
  assert.equal(repo.fichiers, undefined, 'aucun fichier entier');
  assert.ok(repo.configuration.some(file => file.path === 'package.json'));
  assert.deepEqual(repo.fichiersQuiCitentLesModifiés, { 'src/price.js': ['src/cart.js'] });
  assert.deepEqual(result.consulted, ['package.json']);
});

test('a reviewer reads and searches the rest of the repository, without secrets or the working copy', async t => {
  const { patches, respond, prompt, calls } = await fixture(t);
  await respond('0', explore([request('read', { path: 'src/cart.js' }), request('search', { query: 'APPELANT' }), request('search', { query: 'texte introuvable' }),
    request('read', { path: '.env' }), request('read', { path: 'lien' }), request('read', { path: '../repo/.env' }), request('list'), request('list'), request('list')]));
  await respond('default', { ...ready, verdict: 'changes', comment: 'cart.js est à adapter.' });
  const result = await review({ title: 'Devise' }, { cli: 'claude' }, patches);
  assert.equal(await calls(), 2);
  assert.equal(result.verdict, 'changes');
  const { text, data } = await prompt(1);
  const [read, found, missing, env, link, outside, , , extra] = data.lectures.map(item => item.résultat);
  assert.match(read.texte, /^2\t.*APPELANT/m);
  assert.deepEqual(found.occurrences.map(item => [item.path, item.line]), [['src/cart.js', 2]]);
  assert.deepEqual(missing, { total: 0, occurrences: [] });
  for (const refused of [env, link, outside]) assert.match(refused.erreur, /hors périmètre/);
  assert.match(extra.erreur, /Limite de 8 demandes/);
  assert.doesNotMatch(text, /SECRET_ENV|COPIE_DE_TRAVAIL/);
  assert.deepEqual(result.consulted, ['package.json', 'src/cart.js']);
});

test('exploration is bounded and can never become a verdict', async t => {
  const { patches, respond, prompt, calls, args } = await fixture(t);
  await respond('default', explore([request('list', { query: 'src' })]));
  await assert.rejects(review({ title: 'Devise' }, { cli: 'claude' }, patches), /format attendu/);
  assert.equal(await calls(), 3);
  assert.match(await args(1), /"explore"/);
  assert.doesNotMatch(await args(2), /"explore"/);
  assert.match((await prompt(2)).text, /Aucune lecture supplémentaire/);
});

test('without the sources, the review stays on the diff and says so', async t => {
  const { patches, respond, prompt, calls } = await fixture(t);
  await respond('default', ready);
  const result = await review({ title: 'Devise' }, { cli: 'claude' }, [{ ...patches[0], path: null }]);
  const { data, text } = await prompt(0);
  assert.equal(await calls(), 1);
  assert.match(data.dépôts[0].sources, /seul le diff/);
  assert.match(text, /Aucune lecture supplémentaire/);
  assert.deepEqual(result.consulted, []);
});

test('an existing pull request is fetched apart, only at the announced commit', async t => {
  const { dir, patches } = await fixture(t);
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  await writeFile(join(dir, 'bin', 'git'), `#!/bin/sh
case " $* " in
  *" https://github.com/acme/web.git refs/pull/42/head "*) exec '${realGit}' -C "$2" fetch --quiet --no-tags '${patches[0].path}' refs/heads/proposition ;;
esac
exec '${realGit}' "$@"
`, { mode: 0o700 });
  const pull = { origin: 'acme/web', number: '42', sha: patches[0].sha };
  const directory = join(dir, 'intake');
  const path = await checkoutPull(pull, directory);
  const base = await repoBase({ id: 'web', name: 'Web', path, revision: { sha: pull.sha } });
  assert.ok(base.files.has('src/cart.js'));
  await assert.rejects(checkoutPull({ ...pull, sha: 'a'.repeat(40) }, directory), /PR a changé/);
  await assert.rejects(checkoutPull({ ...pull, number: '42/../1' }, directory), /invalide/);
  assert.equal((await readdir(directory)).length, 1, 'un échec ne laisse pas de copie');
});

test('a large diff gets a single reading step, and Ollama refuses one it cannot hold', async t => {
  const { dir, patches, respond, calls } = await fixture(t);
  await respond('default', explore([request('list')]));
  const grow = async size => prepareRevision({ title: 'Gros' }, { bases: [await repoBase({ id: 'web', name: 'Web', path: join(dir, 'repo') })],
    changes: [{ repo: 'web', path: 'big.js', content: '// ligne\n'.repeat(size) }] }, join(dir, 'revisions'));
  await assert.rejects(review({ title: 'Devise' }, { cli: 'claude' }, await grow(4000)), /format attendu/);
  assert.equal(await calls(), 2);
  await assert.rejects(review({ title: 'Devise' }, { cli: 'ollama', model: 'm' }, await grow(8000)), /trop gros pour une revue avec Ollama/);
  assert.equal(patches.length, 1);
});

test('after a correction, the review targets what changed since the reviewed commit', async t => {
  const { dir, patches: [first], respond, prompt, calls } = await fixture(t);
  await respond('default', ready);
  const base = { ...await repoBase({ id: 'web', name: 'Web', path: first.path, revision: { sha: first.sha } }), originalBase: first.base, commitParent: first.sha };
  const [second] = await prepareRevision({ title: 'Correction' }, { bases: [base], changes: [{ repo: 'web', path: 'src/new.js', content: 'export const CORRECTION = 1;\n' }] }, join(dir, 'revisions'));
  const reviewed = [{ id: 'web', sha: first.sha, base: first.base }];
  const task = { title: 'Devise', reviewed, feedback: { verdict: 'changes', review: 'REMARQUE_PRECEDENTE' } };
  const run = async (value, patch = second) => {
    await review({ ...task, ...value }, { cli: 'claude' }, [patch]);
    return (await prompt(await calls() - 1)).data;
  };
  const data = await run({});
  assert.match(data.modifications[0].diff, /CORRECTION/);
  assert.doesNotMatch(data.modifications[0].diff, /currency/);
  assert.deepEqual(data.modifications[0].modifiés.toSorted(), ['src/new.js', 'src/price.js']);
  assert.equal(data.revuePrécédente.review, 'REMARQUE_PRECEDENTE');
  // Every doubt brings the whole proposal back.
  for (const value of [{ automatic: { mode: 'merge' } }, { feedback: {} }, { reviewed: undefined }, { reviewed: [{ ...reviewed[0], base: 'b'.repeat(40) }] },
    { reviewed: [{ ...reviewed[0], sha: 'c'.repeat(40) }] }, { reviewed: [{ ...reviewed[0], sha: second.sha }] }]) {
    const full = await run(value);
    assert.match(full.modifications[0].diff, /currency/, JSON.stringify(value));
    assert.equal(full.revuePrécédente, undefined);
  }
});

test('an oversized proposal is kept so it can be reduced', async t => {
  const { dir, patches: [first] } = await fixture(t);
  const base = await repoBase({ id: 'web', name: 'Web', path: join(dir, 'repo') });
  const error = await prepareRevision({ title: 'Trop gros' }, { bases: [base], changes: [{ repo: 'web', path: 'big.js', content: '// ligne\n'.repeat(25_000) }] }, join(dir, 'revisions'))
    .catch(value => value);
  assert.match(error.message, /250\d{3} octets, pour une limite de 200000.*conservé/);
  const [kept] = error.oversized;
  assert.ok(kept.diff.length <= 60_000);
  assert.ok((await repoBase({ id: 'web', name: 'Web', path: kept.path, revision: { sha: kept.sha } })).files.has('big.js'));
  const reduced = { ...await repoBase({ id: 'web', name: 'Web', path: kept.path, revision: { sha: kept.sha } }), originalBase: kept.base };
  const [patch] = await prepareRevision({ title: 'Réduit' }, { bases: [reduced], changes: [{ repo: 'web', path: 'big.js', content: '// ligne\n' }] }, join(dir, 'revisions'));
  assert.equal(patch.base, first.base);
  assert.deepEqual(patch.files, ['big.js']);
});

test('native Codex reports its real usage, and only its own errors can pause the engine', async t => {
  const { dir } = await fixture(t);
  const script = body => writeFile(join(dir, 'bin', 'codex'), '#!/bin/sh\ncat > /dev/null\n' + body, { mode: 0o700 });
  const events = (...items) => items.map(item => "printf '%s\\n' '" + JSON.stringify(item) + "'\n").join('');
  const state = { projects: [{ id: 'p' }] };
  const run = () => withUsage({ getState: () => state, commit: update => update(state), project: 'p', now: () => new Date().toISOString() },
    () => develop({ title: 'Natif' }, [{ id: 'web', name: 'Web', path: join(dir, 'repo') }], { cli: 'codex', workspaceDevelopment: true }));
  const quoted = { type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'usage limit reached' } };
  await script('echo ok > added.js\n' + events({ type: 'thread.started' }, quoted,
    { type: 'item.completed', item: { type: 'agent_message', text: '{"summary":"Résumé natif","lessons":[]}' } },
    { type: 'turn.completed', usage: { input_tokens: 123456, output_tokens: 789 } }));
  assert.equal((await run()).summary, 'Résumé natif');
  assert.deepEqual(state.usage.map(({ input, output, estimated }) => ({ input, output, estimated })), [{ input: 123456, output: 789, estimated: false }]);
  await script(events({ type: 'thread.started' }, quoted, { type: 'turn.failed', error: { message: 'Connexion perdue' } }) + 'exit 1\n');
  await assert.rejects(run(), error => !error.quota && error.message === 'Connexion perdue');
  await script(events({ type: 'thread.started' }, { type: 'turn.failed', error: { message: 'You hit your usage limit' } }) + 'exit 1\n');
  await assert.rejects(run(), error => error.quota?.engine === 'codex');
  state.engineQuota = {};
  await script('echo "Plain failure" >&2\nexit 2\n');
  await assert.rejects(run(), /Plain failure/);
});
