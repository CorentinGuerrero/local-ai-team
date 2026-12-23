import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { develop, review } from '../../dist/packages/development/development.js';
import { awakeTimeout, keepAwake } from '../../dist/packages/core/process.js';
import { withUsage } from '../../dist/packages/core/usage.js';
import { prepareRevision, repoBase } from '../../dist/packages/development/git.js';
import { checkoutPull } from '../../dist/packages/development/review-context.js';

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
echo "$FORCE_PROMPT_CACHING_5M" >> '${dir}/cache'
# Like Claude Code, a kept conversation leaves its transcript under the projects of the configuration.
case " $* " in *" --session-id "*|*" --resume "*)
  transcripts="$CLAUDE_CONFIG_DIR/projects/$(pwd | sed 's/[^a-zA-Z0-9]/-/g')"
  mkdir -p "$transcripts" && touch "$transcripts/session.jsonl" ;;
esac
if [ -f '${dir}/fail-'$count ]; then echo 'Session introuvable' >&2; exit 1; fi
if [ -f '${dir}/response-'$count ]; then cat '${dir}/response-'$count; else cat '${dir}/response-default'; fi
`, { mode: 0o700 });
  process.env.PATH = join(dir, 'bin') + delimiter + originalPath;
  const originalConfig = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude-config');
  t.after(() => { if (originalConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = originalConfig; });
  return { dir, patches,
    fail: index => writeFile(join(dir, 'fail-' + index), ''),
    transcripts: () => readdir(join(dir, 'claude-config', 'projects')).catch(() => []),
    respond: (name, value) => writeFile(join(dir, 'response-' + name), JSON.stringify(value)),
    calls: async () => (await readdir(join(dir, 'prompts'))).length,
    args: index => readFile(join(dir, 'args', String(index)), 'utf8'),
    cache: async () => (await readFile(join(dir, 'cache'), 'utf8')).slice(0, -1).split('\n'),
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

test('the readings continue the same Claude conversation, so the context already sent comes from the cache', async t => {
  const { patches, respond, prompt, calls, args, fail, transcripts } = await fixture(t);
  await respond('0', explore([request('read', { path: 'src/cart.js' })]));
  await respond('1', explore([request('search', { query: 'APPELANT' })]));
  await respond('default', ready);
  await review({ title: 'Devise' }, { cli: 'claude', model: 'opus' }, patches);
  assert.equal(await calls(), 3);
  const [first, second, third] = await Promise.all([0, 1, 2].map(args));
  const id = first.match(/--session-id\n([0-9a-f-]{36})\n/)?.[1];
  assert.ok(id, first);
  for (const later of [second, third]) assert.match(later, new RegExp('--resume\n' + id + '\n'));
  for (const value of [first, second, third]) assert.doesNotMatch(value, /--no-session-persistence/);
  // The same answer format at every step: a different one would discard the prompt cache.
  const format = value => value.match(/--json-schema\n(.+)/)[1];
  assert.deepEqual([format(second), format(third)], [format(first), format(first)]);
  assert.match((await prompt(2)).text, /Aucune lecture supplémentaire/);
  const followUp = await prompt(2);
  assert.doesNotMatch(followUp.text, /currency|dépôts/, 'le diff et le dépôt ne sont pas renvoyés');
  assert.match(followUp.data.lectures[0].résultat.occurrences[0].path, /src\/cart\.js/, 'seules les nouvelles lectures sont envoyées');
  assert.equal(followUp.data.lectures.length, 1);
  assert.deepEqual(await transcripts(), [], 'la conversation est supprimée après la revue');

  // A conversation that cannot be continued falls back to the whole context, readings included.
  await fail(4);
  await respond('3', explore([request('read', { path: 'src/cart.js' })]));
  await review({ title: 'Devise' }, { cli: 'claude' }, patches);
  assert.equal(await calls(), 6);
  const fallback = await prompt(5);
  assert.match(fallback.data.modifications[0].diff, /currency/);
  assert.match(fallback.data.lectures[0].résultat.texte, /APPELANT/);
  assert.doesNotMatch(await args(5), /--resume|--session-id/);
  assert.match(await args(5), /--no-session-persistence/);
  assert.deepEqual(await transcripts(), []);
});

test('agents use the short prompt cache, unless the person chose the long one', async t => {
  const { patches, respond, cache } = await fixture(t);
  await respond('default', ready);
  const original = { ENABLE_PROMPT_CACHING_1H: process.env.ENABLE_PROMPT_CACHING_1H, FORCE_PROMPT_CACHING_5M: process.env.FORCE_PROMPT_CACHING_5M };
  t.after(() => { for (const [key, value] of Object.entries(original)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  for (const key of Object.keys(original)) delete process.env[key];
  await review({ title: 'Devise' }, { cli: 'claude' }, patches);
  process.env.ENABLE_PROMPT_CACHING_1H = '1';
  await review({ title: 'Devise' }, { cli: 'claude' }, patches);
  assert.deepEqual(await cache(), ['1', '']);
});

test('exploration is bounded and can never become a verdict', async t => {
  const { dir, patches, respond, calls, args } = await fixture(t);
  await respond('default', explore([request('list', { query: 'src' })]));
  await assert.rejects(review({ title: 'Devise' }, { cli: 'claude' }, patches), /format attendu/);
  // Two readings, the conclusion, then one reminder with the final format.
  assert.equal(await calls(), 4);
  assert.match(await args(2), /"explore"/);
  assert.doesNotMatch(await args(3), /"explore"/);
  const reminder = await readFile(join(dir, 'prompts', '3'), 'utf8');
  assert.match(reminder, /^Aucune lecture supplémentaire/);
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
  // One reading, the conclusion, then the reminder.
  assert.equal(await calls(), 3);
  await assert.rejects(review({ title: 'Devise' }, { cli: 'ollama', model: 'm' }, await grow(8000)), /trop gros pour une revue avec Ollama/);
  assert.equal(patches.length, 1);
});

test('after a correction, the review targets what changed since the reviewed commit', async t => {
  const { dir, patches: [first], respond, prompt, calls, args } = await fixture(t);
  await respond('default', ready);
  const base = { ...await repoBase({ id: 'web', name: 'Web', path: first.path, revision: { sha: first.sha } }), originalBase: first.base, commitParent: first.sha };
  const [second] = await prepareRevision({ title: 'Correction' }, { bases: [base], changes: [{ repo: 'web', path: 'src/new.js', content: 'export const CORRECTION = 1;\n' }] }, join(dir, 'revisions'));
  const reviewed = [{ id: 'web', sha: first.sha, base: first.base }];
  const task = { title: 'Devise', reviewed, feedback: { verdict: 'changes', review: 'REMARQUE_PRECEDENTE' } };
  const run = async (value, patch = second) => {
    await review({ ...task, ...value }, { cli: 'claude', model: 'opus' }, [patch]);
    return (await prompt(await calls() - 1)).data;
  };
  const model = async () => (await args(await calls() - 1)).match(/--model\n(\w+)\n/)?.[1];
  const data = await run({});
  assert.equal(await model(), 'sonnet', 'une revue de contrôle passe sur Sonnet');
  assert.match(data.modifications[0].diff, /CORRECTION/);
  assert.doesNotMatch(data.modifications[0].diff, /currency/);
  assert.deepEqual(data.modifications[0].modifiés.toSorted(), ['src/new.js', 'src/price.js']);
  assert.equal(data.revuePrécédente.review, 'REMARQUE_PRECEDENTE');
  // Every doubt brings the whole proposal back.
  for (const value of [{ automatic: { mode: 'merge' } }, { feedback: {} }, { reviewed: undefined }, { reviewed: [{ ...reviewed[0], base: 'b'.repeat(40) }] },
    { reviewed: [{ ...reviewed[0], sha: 'c'.repeat(40) }] }, { reviewed: [{ ...reviewed[0], sha: second.sha }] }]) {
    const full = await run(value);
    assert.equal(await model(), 'opus');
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

test('native development keeps what was written before a timeout or a quota, and measures the cache', async t => {
  const { dir } = await fixture(t);
  const script = body => writeFile(join(dir, 'bin', 'codex'), '#!/bin/sh\nprintf "%s\\n" "$@" > ' + join(dir, 'codex-args') + '\ncat > ' + join(dir, 'codex-prompt') + '\n' + body, { mode: 0o700 });
  const state = { projects: [{ id: 'p' }] };
  const run = (timeoutMinutes = 1, test = undefined) => withUsage({ getState: () => state, commit: update => update(state), project: 'p', now: () => new Date().toISOString() },
    () => develop({ title: 'Natif' }, [{ id: 'web', name: 'Web', path: join(dir, 'repo'), test }], { cli: 'codex', workspaceDevelopment: true, timeoutMinutes })).catch(error => error);
  await script('echo fait > added.js\nsleep 30\n');
  const timeout = await run(0.02);
  assert.match(timeout.message, /Délai dépassé/);
  assert.deepEqual(timeout.unfinished.changes.map(({ path, content }) => [path, content]), [['added.js', 'fait\n']]);
  assert.match(await readFile(join(dir, 'codex-args'), 'utf8'), /features\.browser_use=false/);
  await script('echo fait > added.js\necho "You hit your usage limit" >&2\nexit 1\n');
  const quota = await run();
  assert.equal(quota.quota.engine, 'codex');
  assert.equal(quota.unfinished.changes.length, 1);
  state.engineQuota = {};
  // Nothing written, or something that cannot become a proposal: the original error stays.
  await script('echo Panne >&2\nexit 1\n');
  assert.equal((await run()).unfinished, undefined);
  await script('printf "\\000" > binary.bin\necho Panne >&2\nexit 1\n');
  const binary = await run();
  assert.deepEqual([binary.message, binary.unfinished], ['Panne', undefined]);
  await script("echo fait > added.js\nprintf '%s\\n' '" + JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 5 } }) + "'\n");
  await run(1, { mode: 'container', image: 'node', command: 'npm test' });
  assert.deepEqual([state.usage.at(-1).input, state.usage.at(-1).cached], [100, 80]);
  assert.match(await readFile(join(dir, 'codex-prompt'), 'utf8'), /seulement les tests liés à tes modifications/);
});

test('Codex gets a temporary folder in its copy, and leftovers of its tools never block the proposal', async t => {
  const { dir } = await fixture(t);
  const script = body => writeFile(join(dir, 'bin', 'codex'), '#!/bin/sh\ncat > /dev/null\nfor arg do case "$arg" in shell_environment_policy.set.TMPDIR=*) tmp=$(printf %s "${arg#*=}" | tr -d \\");; esac; done\n' + body, { mode: 0o700 });
  const run = () => develop({ title: 'Natif' }, [{ id: 'web', name: 'Web', path: join(dir, 'repo') }], { cli: 'codex', workspaceDevelopment: true });
  await script('test -d "$tmp" || exit 3\nprintf "\\000" > "$tmp/cache.bin"\ngit add -A\nprintf "\\000" > xcrun_db\ngit add -A\necho fait > added.js\n');
  assert.deepEqual((await run()).changes.map(change => change.path), ['added.js']);
  await script('printf "\\000" > logo.bin\n');
  await assert.rejects(run(), /hors périmètre : logo\.bin/);
  // A valid text file may contain the replacement character; invalid UTF-8 is refused and named.
  await script("printf 'export const inconnu = \\357\\277\\275;\\n' > remplacement.js\n");
  assert.deepEqual((await run()).changes.map(change => [change.path, change.content]), [['remplacement.js', 'export const inconnu = \uFFFD;\n']]);
  await script("printf 'caf\\351\\n' > latin1.txt\n");
  await assert.rejects(run(), /fichier non textuel : latin1\.txt\. Seuls les fichiers texte en UTF-8/);
});

test('a Mac stays awake while at least one agent works', async t => {
  const { dir } = await fixture(t);
  const log = join(dir, 'awake');
  await writeFile(join(dir, 'bin', 'caffeinate'), '#!/bin/sh\ntrap "echo stop >> ' + log + '; exit" TERM\necho "start $*" >> ' + log + '\nwhile :; do sleep 0.05; done\n', { mode: 0o700 });
  const lines = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
  const until = async count => { for (let i = 0; i < 100 && (await lines()).length < count; i++) await new Promise(done => setTimeout(done, 30)); };
  let finish;
  const long = keepAwake(() => new Promise(done => { finish = done; }), 'darwin');
  await until(1);
  await assert.rejects(keepAwake(async () => { throw new Error('échec'); }, 'darwin'), /échec/);
  await new Promise(done => setTimeout(done, 200));
  assert.deepEqual(await lines(), ['start -i -w ' + process.pid]);
  finish('fini');
  assert.equal(await long, 'fini');
  await until(2);
  assert.equal((await lines()).at(-1), 'stop');
  const pause = () => new Promise(done => setTimeout(done, 200));
  await keepAwake(pause, 'linux');
  process.env.LOCAL_AI_TEAM_KEEP_AWAKE = 'off';
  await keepAwake(pause, 'darwin');
  delete process.env.LOCAL_AI_TEAM_KEEP_AWAKE;
  assert.equal((await lines()).length, 2);
});

test('sleep time never consumes the timeout of an agent', async () => {
  let now = 0;
  let expired = 0;
  const wait = () => new Promise(done => setTimeout(done, 25));
  const cancel = awakeTimeout(() => { expired++; }, 100, () => now, 10);
  now += 3_600_000;
  await wait();
  assert.equal(expired, 0, 'une heure de veille ne consomme pas le délai');
  for (let i = 0; i < 6; i++) {
    now += 30;
    await wait();
  }
  assert.equal(expired, 1, 'le temps éveillé le consomme, une seule fois');
  cancel();
  const canceled = awakeTimeout(() => { expired++; }, 20, Date.now, 10);
  canceled();
  await wait();
  await wait();
  assert.equal(expired, 1);
});

test('a tech lead with review skills receives their method sheets, and only those', async t => {
  const { patches, respond, prompt } = await fixture(t);
  await respond('default', ready);
  await review({ title: 'Devise' }, { cli: 'claude', skills: ['revue-sans-bruit', 'erreurs-silencieuses', 'tests-et-cas-limites'] }, patches);
  const { text } = await prompt(0);
  assert.match(text, /Méthode à appliquer :\n- Revue sans bruit : .*\n- Erreurs silencieuses : /);
  assert.doesNotMatch(text, /Tests et cas limites/);
  assert.ok(text.indexOf('Méthode à appliquer') < text.lastIndexOf('\n\n{'), 'La méthode reste dans les consignes, avant les données.');
});
