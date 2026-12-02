import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

test('in the draft workflow the developer opens the PR and the tech lead reviews it there until it is ready', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-pull-first-'));
  const previous = { ...process.env };
  t.after(async () => {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    await rm(tmp, { recursive: true, force: true });
  });
  const bin = join(tmp, 'bin');
  const web = join(tmp, 'web');
  const github = join(tmp, 'github.json');
  await Promise.all([mkdir(bin), mkdir(web)]);
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const git = (...args) => execFileSync(realGit, ['-C', web, '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', ...args], { encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  await writeFile(join(web, 'README.md'), '# Original\n');
  git('add', '.');
  git('commit', '-qm', 'Base');
  git('remote', 'add', 'origin', 'https://github.com/acme/web.git');
  await writeFile(github, JSON.stringify({ pulls: [], reviews: [], reads: {}, graphql: 0 }));
  Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: join(tmp, 'data'), LOCAL_AI_TEAM_REAL_GIT: realGit, LOCAL_AI_TEAM_LOCAL_WEB: web,
    LOCAL_AI_TEAM_GITHUB: github, LOCAL_AI_TEAM_CHECK_POLL_MS: '20', LOCAL_AI_TEAM_PUSH_LOG: join(tmp, 'push.log'), LOCAL_AI_TEAM_BASE: git('rev-parse', 'HEAD'),
    LOCAL_AI_TEAM_VERDICTS: join(tmp, 'verdicts'), LOCAL_AI_TEAM_PROMPTS: join(tmp, 'prompts.jsonl'), LOCAL_AI_TEAM_BREAK: join(tmp, 'break'), PATH: bin + delimiter + process.env.PATH });
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  // Developer and reviewer: the first review asks for changes, the following ones approve.
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const fs = await import('node:fs/promises');
await fs.appendFile(process.env.LOCAL_AI_TEAM_PROMPTS, JSON.stringify(prompt) + '\\n');
const file = [{ repo: process.env.LOCAL_AI_TEAM_REPO, path: 'README.md' }];
// When asked, one correction breaks the tests, then the next one repairs them.
const step = await fs.readFile(process.env.LOCAL_AI_TEAM_BREAK, 'utf8').catch(() => '');
const broken = async () => step === 'break' && prompt.startsWith('Propose') && (await fs.writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'repair'), true);
const repaired = async () => step === 'repair' && prompt.startsWith('Propose') && (await fs.rm(process.env.LOCAL_AI_TEAM_BREAK), true);
// 'big' proposes a diff over the limit, then 'reduce' removes it while answering the same review.
const extra = Array.from({ length: 16 }, (_, index) => ({ repo: file[0].repo, path: 'big-' + index + '.md' }));
// Native development: interrupted after writing a file, then resumed and found complete.
if (prompt.startsWith('Réalise')) {
  if (step === 'crash') {
    await fs.writeFile('NATIVE.md', '# Natif\\n');
    await fs.writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'resume');
    console.error('Connexion perdue');
    process.exitCode = 1;
  } else console.log(JSON.stringify({ summary: await fs.readFile('NATIVE.md', 'utf8').then(() => 'Travail complet', () => 'Fichier perdu'), lessons: [] }));
}
else if (['big', 'reduce'].includes(step) && prompt.startsWith('Identifie')) console.log(JSON.stringify({ files: step === 'big' ? extra : [...extra.slice(1), file[0]] }));
else if (['big', 'reduce'].includes(step) && prompt.startsWith('Propose')) {
  await fs.writeFile(process.env.LOCAL_AI_TEAM_BREAK, step === 'big' ? 'reduce' : 'done');
  console.log(JSON.stringify({ summary: 'Taille', changes: step === 'big' ? extra.map(item => ({ ...item, content: '€'.repeat(5900) }))
    : extra.slice(1).map(item => ({ ...item, content: null })) }));
}
else if (prompt.startsWith('Identifie')) console.log(JSON.stringify({ files: file }));
// Passes checked by GitHub only: one that its checks reject, its repair, then one that nothing checks.
else if (['ci', 'ci-repair', 'unchecked'].includes(step) && prompt.startsWith('Propose')) {
  await fs.writeFile(process.env.LOCAL_AI_TEAM_BREAK, step === 'ci' ? 'ci-repair' : 'done');
  console.log(JSON.stringify({ summary: 'Vérifié par la CI', changes: [{ ...file[0], content: '# Updated\\n' + step + '\\n' }] }));
}
else if (prompt.startsWith('Propose')) console.log(JSON.stringify({ summary: 'Mise à jour du README',
  changes: [{ ...file[0], content: await broken() ? '# Broken\\n' : await repaired() ? '# Updated\\nRéparé.\\n' : prompt.includes('suggestions non bloquantes') ? '# Updated\\nCorrigé.\\nSuggestion appliquée.\\n'
    : prompt.includes('Corrige la proposition existante') ? '# Updated\\nCorrigé.\\n' : '# Updated\\n' }] }));
else if (prompt.startsWith('Tu relis')) {
  const count = Number(await fs.readFile(process.env.LOCAL_AI_TEAM_VERDICTS, 'utf8').catch(() => '0'));
  await fs.writeFile(process.env.LOCAL_AI_TEAM_VERDICTS, String(count + 1));
  // First review: changes. Second: approved with a suggestion and a line remark. Then approved as is.
  console.log(JSON.stringify(count === 0 ? { verdict: 'changes', comment: 'Ajouter une ligne de correction.', suggestions: [],
    comments: [{ path: 'README.md', line: 1, body: 'Titre à préciser.' }, { path: 'README.md', line: 40, body: 'Hors du diff.' }] }
    : count === 1 ? { verdict: 'ready', comment: 'Correct.', suggestions: ['Ajouter une ligne sur la suggestion.'],
      comments: [{ path: 'README.md', line: 2, body: 'Ligne bienvenue.' }, { path: 'README.md', line: 40, body: 'Hors du diff.' }] }
    : { verdict: 'ready', comment: 'Rien à ajouter.', suggestions: [], comments: [] }));
} else console.log('OK');
`, { mode: 0o700 });
  await writeFile(join(bin, 'docker'), `#!/usr/bin/env node
const fs = await import('node:fs/promises');
const args = process.argv.slice(2);
if (args[0] === 'run') {
  const path = args[args.indexOf('--mount') + 1].match(/source=(.*),target=/)?.[1];
  if (!(await fs.readFile(path + '/README.md', 'utf8')).includes('# Updated')) process.exitCode = 1;
  else console.log('tests ok');
}
`, { mode: 0o700 });
  await writeFile(join(bin, 'git'), `#!/bin/sh
case " $* " in
  *" https://github.com/acme/web.git +refs/"*)
    for ref do previous=$last; last=$ref; done
    exec "$LOCAL_AI_TEAM_REAL_GIT" -C "$2" fetch --no-tags --quiet "$LOCAL_AI_TEAM_LOCAL_WEB" "$previous" "$last"
    ;;
  *" fetch --quiet --no-tags origin "*)
    for ref do :; done
    exec "$LOCAL_AI_TEAM_REAL_GIT" -C "$2" -c "$4" fetch --quiet --no-tags "$LOCAL_AI_TEAM_LOCAL_WEB" "$ref"
    ;;
esac
for arg do
  if [ "$arg" = push ]; then
    printf '%s\\n' "$*" >> "$LOCAL_AI_TEAM_PUSH_LOG"
    exit 0
  fi
done
exec "$LOCAL_AI_TEAM_REAL_GIT" "$@"
`, { mode: 0o700 });
  // GitHub keeps the PR head (the last pushed commit), its draft state and the posted reviews.
  await writeFile(join(bin, 'gh'), `#!/usr/bin/env node
let input = '';
for await (const chunk of process.stdin) input += chunk;
const fs = await import('node:fs/promises');
const args = process.argv.slice(2);
const endpoint = args.at(-1);
if (args[0] === 'run') {
  console.log('npm run typecheck\\nerror TS2339: Property usage does not exist.');
  process.exit(0);
}
const state = JSON.parse(await fs.readFile(process.env.LOCAL_AI_TEAM_GITHUB, 'utf8'));
const save = () => fs.writeFile(process.env.LOCAL_AI_TEAM_GITHUB, JSON.stringify(state));
const pushes = (await fs.readFile(process.env.LOCAL_AI_TEAM_PUSH_LOG, 'utf8').catch(() => '')).trim().split('\\n').filter(Boolean);
// A merge made from GitHub (« Update branch ») is the PR head until the next push.
const merged = state.merge?.pushes === pushes.length ? state.merge : null;
const head = merged?.sha || pushes.at(-1)?.split(' ').at(-1).split(':')[0];
// Issue 31 loses its label after the mission starts, as if someone took it back during development.
const issue = number => ({ number, title: 'Issue ' + number, state: 'open', body: 'Modifier le README',
  labels: number === 31 && state.reads[31] >= 2 ? [] : [{ name: 'ai-team-ready' }] });
if (endpoint === 'repos/acme/web') console.log('{"default_branch":"main"}');
else if (endpoint.startsWith('repos/acme/web/issues?')) console.log(JSON.stringify([[issue(19), issue(31)]]));
else if (/issues\\/\\d+$/.test(endpoint)) {
  const number = Number(endpoint.split('/').at(-1));
  state.reads[number] = (state.reads[number] || 0) + 1;
  await save();
  console.log(JSON.stringify(issue(number)));
} else if (endpoint.endsWith('/branches/main')) console.log(JSON.stringify({ commit: { sha: process.env.LOCAL_AI_TEAM_BASE } }));
else if (endpoint.includes('/pulls?')) console.log('[]');
else if (endpoint.includes('/check-runs?')) {
  // The checks of a pushed commit: still running, then failed, then passed for the next commit.
  state.checkCalls = (state.checkCalls || 0) + 1;
  await save();
  const run = state.checkCalls === 1 ? { status: 'in_progress', conclusion: null } : state.checkCalls === 2 ? { status: 'completed', conclusion: 'failure' }
    : { status: 'completed', conclusion: 'success' };
  console.log(JSON.stringify([{ check_runs: [{ name: 'tests', ...run, details_url: 'https://github.com/acme/web/actions/runs/7/job/8' }, { name: 'autre', status: 'queued' }] }]));
}
else if (endpoint.endsWith('/pulls') && input) {
  state.pulls.push(JSON.parse(input));
  await save();
  console.log(JSON.stringify({ html_url: 'https://github.com/acme/web/pull/12' }));
} else if (endpoint.endsWith('/issues/12/comments')) {
  if (input) { (state.comments ||= []).push(JSON.parse(input)); await save(); console.log('{"html_url":"https://github.com/acme/web/pull/12#comment"}'); }
  else console.log(JSON.stringify([state.comments || []]));
} else if (endpoint.endsWith('/pulls/12/reviews')) {
  // The second review's line comments are refused, as GitHub does for a line it cannot place.
  if (input && JSON.parse(input).comments && state.reviews.length === 1) { console.error('HTTP 422: Unprocessable Entity'); process.exitCode = 1; }
  else if (input) { state.reviews.push(JSON.parse(input)); await save(); console.log('{"html_url":"https://github.com/acme/web/pull/12#review"}'); }
  else console.log(JSON.stringify([state.reviews]));
} else if (endpoint.endsWith('/pulls/12')) {
  console.log(JSON.stringify({ state: 'open', head: { sha: head, ref: merged?.ref, repo: { full_name: 'acme/web' } }, base: { ref: 'main' }, draft: state.pulls.at(-1)?.draft && !state.graphql, node_id: 'PR_12' }));
} else if (endpoint === 'graphql') {
  state.graphql++;
  await save();
  console.log('{"data":{"markPullRequestReadyForReview":{"pullRequest":{"isDraft":false}}}}');
} else process.exitCode = 1;
`, { mode: 0o700 });

  const { server } = await import('../server.mjs');
  const request = (url, payload) => new Promise(done => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url,
      headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' } });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, JSON.parse(body)]); } });
  });
  const state = async () => (await request('/api/state'))[1];
  const { id: project } = (await request('/api/action', { action: 'project', name: 'Web' }))[1];
  const act = async (fields, expected = 200) => {
    const [status, body] = await request('/api/action', { project, ...fields });
    assert.equal(status, expected, JSON.stringify(body));
    return body;
  };
  const until = async (predicate, label) => {
    for (let index = 0; index < 300; index++) {
      const value = await state();
      if (await predicate(value)) return value;
      await delay(30);
    }
    assert.fail('En attente : ' + label + '\n' + JSON.stringify((await state()).tasks.map(task => [task.issue?.number, task.status, task.error, task.automatic])) +
      '\n' + await readFile(process.env.LOCAL_AI_TEAM_GITHUB, 'utf8'));
  };
  await act({ action: 'repo', name: 'acme/web', path: web });
  const repo = (await state()).repos[0].id;
  process.env.LOCAL_AI_TEAM_REPO = repo;
  await act({ action: 'repoTest', id: repo, mode: 'container', image: 'node:22', command: 'npm test' });
  await act({ action: 'agent', name: 'Dev', role: 'Développeur', cli: 'claude' });
  await act({ action: 'agent', name: 'Lead', role: 'Tech Lead', cli: 'claude' });
  const [developer, reviewer] = (await state()).agents.map(agent => agent.id);
  await act({ action: 'autonomy', mode: 'draft', label: 'ai-team-ready', developer, reviewer, polish: 'on', ['repo:' + repo]: 'on' });
  await act({ action: 'autonomyNow' });

  const task = number => current => current.tasks.find(item => item.issue?.number === number);
  const done = await until(current => task(19)(current)?.automatic?.stage === 'draft' && task(19)(current).status === 'ready', 'PR prête');
  const mission = task(19)(done);
  const remote = JSON.parse(await readFile(process.env.LOCAL_AI_TEAM_GITHUB, 'utf8'));
  const pushes = (await readFile(process.env.LOCAL_AI_TEAM_PUSH_LOG, 'utf8')).trim().split('\n');
  const [first, second] = pushes.map(line => line.split(' ').at(-1).split(':'));
  assert.equal(remote.pulls.length, 1, 'une seule PR, ouverte en brouillon par le développeur');
  assert.equal(remote.pulls[0].draft, true);
  assert.match(remote.pulls[0].body, /### Tests\n\n- acme\/web · tests réussis/);
  assert.match(remote.pulls[0].body, /Closes #19/);
  assert.equal(pushes.length, 3);
  const third = pushes[2].split(' ').at(-1).split(':');
  assert.deepEqual([second[1], third[1]], [first[1], first[1]], 'les corrections sont poussées sur la branche de la PR');
  assert.match(pushes[1], new RegExp('--force-with-lease=' + first[1] + ':' + first[0]));
  assert.match(pushes[2], new RegExp('--force-with-lease=' + first[1] + ':' + second[0]));
  assert.deepEqual(remote.reviews.map(review => [review.event, review.commit_id, review.body.split('\n')[0]]), [
    ['COMMENT', first[0], '**Revue du tech lead · Lead · Corrections demandées**'],
    ['COMMENT', second[0], '**Revue du tech lead · Lead · Validée avec suggestions, le développeur les traite**'],
    ['COMMENT', third[0], '**Revue du tech lead · Lead · Validée, prête pour ta revue**']]);
  assert.match(remote.reviews[1].body, /\*\*Suggestions\*\*\n\n- Ajouter une ligne sur la suggestion\./);
  // The developer answers each review in the PR conversation when pushing a correction.
  assert.deepEqual(remote.comments.map(comment => comment.body.split('\n')[0]),
    ['**Réponse du développeur · ' + second[0].slice(0, 7) + '**', '**Réponse du développeur · ' + third[0].slice(0, 7) + '**']);
  // Line remarks are attached to the diff; the one outside it stays in the review text.
  assert.deepEqual(remote.reviews[0].comments, [{ path: 'README.md', line: 1, side: 'RIGHT', body: 'Titre à préciser.' }]);
  assert.match(remote.reviews[0].body, /\*\*Autres remarques\*\*\n\n- `README\.md:40` — Hors du diff\./);
  // Refused line comments fall back to the review text, so the trace stays on GitHub.
  assert.equal(remote.reviews[1].comments, undefined);
  assert.match(remote.reviews[1].body, /\*\*Remarques par ligne\*\*\n\n- `README\.md:2` — Ligne bienvenue\.\n- `README\.md:40` — Hors du diff\./);
  assert.equal(remote.graphql, 1, 'la PR sort du brouillon après validation');
  // The suggestions pass gives the developer the whole review: suggestions and line remarks.
  const proposals = (await readFile(process.env.LOCAL_AI_TEAM_PROMPTS, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(prompt => prompt.startsWith('Propose'));
  assert.equal(proposals.length, 3);
  assert.match(proposals[2], /suggestions non bloquantes/);
  assert.match(proposals[2], /Ajouter une ligne sur la suggestion\./);
  assert.match(proposals[2], /"path":"README\.md","line":2,"body":"Ligne bienvenue\."/);
  assert.match(proposals[1], /"path":"README\.md","line":1,"body":"Titre à préciser\."/);
  assert.deepEqual([mission.publication.early, mission.publication.draft, mission.publication.sha, mission.fixRounds, mission.suggestionsRound],
    [true, false, third[0], 2, true]);
  assert.match(mission.automatic.detail, /prête pour ta revue/);
  assert.ok(done.journal.some(entry => entry.title.startsWith('PR prête pour ta revue') && entry.links?.[0].endsWith('/pull/12')));

  // Buttons on the open PR: ask the tech lead for a new review, then send its remarks back to the developer.
  const remoteState = async () => JSON.parse(await readFile(process.env.LOCAL_AI_TEAM_GITHUB, 'utf8'));
  const settled = current => task(19)(current)?.status === 'ready' && task(19)(current).automatic?.stage === 'draft';
  await act({ action: 'taskRequestReview', id: mission.id });
  await until(async current => settled(current) && (await remoteState()).reviews.length === 4, 'revue redemandée');
  let after = await remoteState();
  assert.deepEqual([after.reviews[3].commit_id, after.reviews[3].body.split('\n')[0]], [third[0], '**Revue du tech lead · Lead · Validée, prête pour ta revue**']);
  assert.equal((await readFile(process.env.LOCAL_AI_TEAM_PUSH_LOG, 'utf8')).trim().split('\n').length, 3, 'une revue redemandée ne repasse pas par le développeur');
  // The developer finds nothing left to change: it answers on the PR and nothing is pushed.
  await act({ action: 'taskAddressReview', id: mission.id });
  await until(async current => settled(current) && (await remoteState()).comments.length === 3, 'remarques traitées');
  after = await remoteState();
  assert.match(after.comments[2].body, /^\*\*Réponse du développeur · aucune modification\*\*\n\nMise à jour du README/);
  assert.equal((await readFile(process.env.LOCAL_AI_TEAM_PUSH_LOG, 'utf8')).trim().split('\n').length, 3);
  const answered = task(19)(await state());
  assert.deepEqual([answered.review?.verdict, answered.error, answered.automatic.detail], ['ready', null, 'Le développeur n’a rien modifié et a répondu sur la PR.']);

  // A correction whose tests fail is not pushed: the developer corrects it on its own, on top of the commit published on the PR.
  await writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'break');
  await act({ action: 'taskAddressReview', id: mission.id });
  await until(current => settled(current) && task(19)(current).publication.sha !== third[0], 'correction réparée poussée');
  const repairedPushes = (await readFile(process.env.LOCAL_AI_TEAM_PUSH_LOG, 'utf8')).trim().split('\n');
  assert.equal(repairedPushes.length, 4, 'seule la correction réparée est poussée');
  assert.equal(task(19)(await state()).error, null);
  assert.match(repairedPushes[3], new RegExp('--force-with-lease=' + first[1] + ':' + third[0]));

  // Main is merged into the PR from GitHub: the next correction builds on that merge instead of overwriting it.
  const fourth = repairedPushes[3].split(' ').at(-1).split(':')[0];
  await writeFile(join(web, 'OTHER.md'), 'Ailleurs\n');
  git('add', 'OTHER.md');
  git('commit', '-qm', 'Main avance');
  git('fetch', '-q', task(19)(await state()).patches[0].path, fourth);
  git('checkout', '-qb', first[1], fourth);
  git('merge', '-q', '--no-edit', 'main');
  const merge = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  await writeFile(github, JSON.stringify({ ...await remoteState(), merge: { sha: merge, ref: first[1], pushes: 4 } }));
  await act({ action: 'taskAddressReview', id: mission.id });
  await until(current => settled(current) && task(19)(current).publication.sha !== merge, 'correction poussée après le merge');
  const afterMerge = (await readFile(process.env.LOCAL_AI_TEAM_PUSH_LOG, 'utf8')).trim().split('\n');
  assert.equal(afterMerge.length, 5, JSON.stringify(task(19)(await state()).error));
  assert.match(afterMerge[4], new RegExp('--force-with-lease=' + first[1] + ':' + merge));
  const merged = task(19)(await state()).patches[0];
  assert.equal(git('rev-parse', 'main'), merged.base, 'le diff est relu par rapport à main après le merge');
  assert.deepEqual(merged.files, ['README.md']);
  assert.equal((await act({ action: 'taskRequestReview', id: 'inconnue' }, 400)).error, 'Cette action concerne une PR ouverte par l’équipe, quand aucune étape n’est en cours.');

  // A diff over the limit fails with its work kept; the retry reduces it and still answers the last review.
  const before = task(19)(await state());
  await writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'big');
  await act({ action: 'taskAddressReview', id: mission.id });
  const oversized = task(19)(await until(current => task(19)(current)?.status === 'failed', 'diff trop gros'));
  assert.match(oversized.error, /^Le diff fait \d{6} octets, pour une limite de 200000\. Le travail est conservé/);
  assert.equal(oversized.publication.sha, before.publication.sha, 'rien n’est poussé');
  assert.equal(oversized.patches[0].files.length, 17);
  await act({ action: 'taskRequestReview', id: mission.id }, 400);
  await act({ action: 'taskRetry', id: mission.id });
  await until(current => settled(current) && task(19)(current).publication.sha !== before.publication.sha, 'diff réduit poussé');
  assert.deepEqual(task(19)(await state()).patches[0].files.toSorted(), ['README.md', 'big-0.md']);
  const prompts = (await readFile(process.env.LOCAL_AI_TEAM_PROMPTS, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const reduction = JSON.parse(prompts.findLast(prompt => prompt.startsWith('Propose')).split('\n\n').at(-1));
  assert.match(reduction.instructions, /ne doit pas dépasser 200000\. Réduis-le/);
  assert.equal(reduction.revuePrécédente.review, 'Rien à ajouter.');
  const lastReview = JSON.parse(prompts.findLast(prompt => prompt.startsWith('Tu relis')).split('\n\n').at(-1));
  assert.equal(lastReview.revuePrécédente.review, 'Rien à ajouter.');
  assert.equal(lastReview.modifications[0].depuis, before.publication.sha, 'la revue porte sur les changements depuis le dernier commit relu');

  // An interrupted native development keeps its files; found complete at the retry, it goes on to tests and review.
  const agent = { action: 'agent', id: developer, name: 'Dev', role: 'Développeur', cli: 'claude' };
  await act({ ...agent, workspaceDevelopment: 'on' });
  const published = task(19)(await state()).publication.sha;
  await writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'crash');
  await act({ action: 'taskAddressReview', id: mission.id });
  const interrupted = task(19)(await until(current => task(19)(current)?.status === 'failed', 'développement interrompu'));
  assert.equal(interrupted.error, 'Connexion perdue. Le travail est conservé : relance la mission pour le continuer.');
  assert.equal(interrupted.patches[0].unfinished, true);
  assert.equal(interrupted.publication.sha, published, 'un travail inachevé n’est pas poussé');
  await act({ action: 'taskPublish', id: mission.id, revision: interrupted.candidate, approved: 'on', text: 'Non.' }, 400);
  await act({ action: 'taskRetry', id: mission.id });
  await until(current => settled(current) && task(19)(current).publication.sha !== published, 'travail repris et poussé');
  const resumed = task(19)(await state());
  assert.ok(resumed.patches[0].files.includes('NATIVE.md'));
  assert.equal(resumed.patches[0].unfinished, undefined);
  assert.equal(resumed.summary, 'Travail complet');
  const native = (await readFile(process.env.LOCAL_AI_TEAM_PROMPTS, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).findLast(prompt => prompt.startsWith('Réalise'));
  assert.match(native, /développement interrompu\. Continue-le/);
  // Without the option, suggestions come back with the approved pull request instead of starting another pass.
  await act(agent);
  await act({ action: 'autonomy', mode: 'draft', label: 'ai-team-ready', developer, reviewer, ['repo:' + repo]: 'on' });
  await writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'done');
  await writeFile(process.env.LOCAL_AI_TEAM_VERDICTS, '1');
  const rounds = (await remoteState()).reviews.length;
  const proposed = async () => (await readFile(process.env.LOCAL_AI_TEAM_PROMPTS, 'utf8')).trim().split('\n').filter(line => /^Propose|^Identifie/.test(JSON.parse(line))).length;
  const proposedBefore = await proposed();
  await act({ action: 'taskRequestReview', id: mission.id });
  await until(async current => settled(current) && (await remoteState()).reviews.length === rounds + 1, 'revue avec suggestions');
  await delay(150);
  const suggested = task(19)(await state());
  assert.equal(await proposed(), proposedBefore, 'le développeur n’est pas relancé');
  assert.deepEqual([suggested.status, suggested.review.suggestions.length, suggested.publication.sha], ['ready', 1, resumed.publication.sha]);

  // Without tests of its own, a pass waits for the configured GitHub checks of its commit: their failure goes
  // back to the developer, and the tech lead reviews the repair with their success.
  await act({ action: 'repoTest', id: repo, mode: 'container', image: '', command: '', checks: 'tests' });
  await writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'ci');
  await act({ action: 'taskAddressReview', id: mission.id });
  await until(async current => settled(current) && (await remoteState()).checkCalls === 3, 'CI réparée');
  const checked = task(19)(await state());
  assert.deepEqual(checked.tests.map(test => [test.source, test.state, test.note]), [[undefined, 'skipped', 'Aucune commande de test configurée.'],
    ['github', 'passed', 'Contrôles GitHub réussis : tests.']]);
  assert.equal(checked.unverified, false);
  const sent = (await readFile(process.env.LOCAL_AI_TEAM_PROMPTS, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.match(sent.findLast(prompt => prompt.startsWith('Propose')), /Contrôle GitHub en échec : tests\.[^]*error TS2339/, 'le développeur reçoit le journal de la CI');
  assert.match(sent.findLast(prompt => prompt.startsWith('Tu relis')), /Contrôles GitHub réussis/, 'le tech lead relit avec le résultat de la CI');

  // Approved without any test, local or on GitHub, the PR is not presented as ready: put back in draft, it stays there.
  await act({ action: 'repoTest', id: repo, mode: 'container', image: '', command: '', checks: '' });
  await writeFile(github, JSON.stringify({ ...await remoteState(), graphql: 0 }));
  await writeFile(process.env.LOCAL_AI_TEAM_BREAK, 'unchecked');
  await act({ action: 'taskAddressReview', id: mission.id });
  await until(current => settled(current) && task(19)(current).summary === 'Vérifié par la CI' && task(19)(current).unverified, 'validée sans test');
  const unchecked = task(19)(await state());
  assert.match(unchecked.automatic.detail, /aucun test ne l’a vérifiée : elle reste en brouillon/);
  const uncheckedReview = (await remoteState()).reviews.at(-1);
  assert.match(uncheckedReview.body, /^\*\*Revue du tech lead · Lead · Validée sans test, à vérifier avant de fusionner\*\*/);
  assert.equal((await remoteState()).graphql, 0, 'la PR n’est pas sortie du brouillon');
  assert.ok((await state()).journal.some(entry => entry.title === 'PR validée sans test · ' + unchecked.title));

  // An issue whose label is removed during development is not published.
  await act({ action: 'autonomyNow' });
  const blocked = task(31)(await until(current => task(31)(current)?.status === 'ready' && task(31)(current).automatic.stage === 'blocked', 'label retiré'));
  assert.equal(blocked.publication, undefined);
  assert.match(blocked.automatic.detail, /la PR n’a pas été ouverte/);
  assert.equal(JSON.parse(await readFile(process.env.LOCAL_AI_TEAM_GITHUB, 'utf8')).pulls.length, 1);
});
