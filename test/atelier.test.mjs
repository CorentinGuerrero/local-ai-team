import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import { test } from 'node:test';

test('Local AI Team checks real Git revisions and gates GitHub writes for manual and autonomous missions', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-test-'));
  try {
    const data = join(tmp, 'storage');
    const bin = join(tmp, 'bin');
    const modelLog = join(tmp, 'models.log');
    const githubLog = join(tmp, 'github.log');
    const pushLog = join(tmp, 'git-push.log');
    const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    await mkdir(bin);
    // The extensionless fake CLIs use top-level await, including on Node 22.13.
    await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
    Object.assign(process.env, {
      LOCAL_AI_TEAM_DATA_DIR: data, LOCAL_AI_TEAM_MODEL_LOG: modelLog, LOCAL_AI_TEAM_GITHUB_LOG: githubLog, LOCAL_AI_TEAM_PUSH_LOG: pushLog, LOCAL_AI_TEAM_REAL_GIT: realGit,
      LOCAL_AI_TEAM_QUEUE_RELEASE: join(tmp, 'release-queue'),
      PATH: bin + delimiter + process.env.PATH,
    });
    const cli = `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const flags = process.argv.slice(2);
const model = flags[flags.indexOf('--model') + 1];
const fs = await import('node:fs/promises');
await fs.appendFile(process.env.LOCAL_AI_TEAM_MODEL_LOG, JSON.stringify({cli:process.argv[1].split('/').at(-1),model,prompt})+'\\n');
if (prompt.startsWith('Tu relis') && process.env.LOCAL_AI_TEAM_REVIEW_QUOTA && await fs.rm(process.env.LOCAL_AI_TEAM_REVIEW_QUOTA).then(() => true, () => false)) {
  console.error("You've hit your session limit · resets 3pm (Europe/Paris)");
  process.exit(1);
}
if (prompt.includes('ATTENDRE_LE_SIGNAL') || (prompt.startsWith('Tu relis') && process.env.LOCAL_AI_TEAM_HOLD_REVIEW)) {
  if (process.env.LOCAL_AI_TEAM_HOLD_REVIEW) await fs.writeFile(process.env.LOCAL_AI_TEAM_HOLD_REVIEW, 'waiting');
  // The test always releases the agent; the deadline only keeps a forgotten hold from blocking forever.
  for (const deadline = Date.now() + 30000; Date.now() < deadline;) {
    if (await fs.access(process.env.LOCAL_AI_TEAM_QUEUE_RELEASE).then(() => true, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
}
const files = (process.env.LOCAL_AI_TEAM_AUTONOMY ? ['web'] : ['web', 'api']).map(repo => ({repo: process.env['LOCAL_AI_TEAM_REPO_' + repo], path: 'README.md'}));
if (prompt.startsWith('Identifie') && prompt.includes('Relancer le moteur de test') && !prompt.includes('Corrige cette erreur de sélection')) {
  console.log(JSON.stringify({files: [{repo: 'dépôt incorrect', path: 'README.md'}]}));
}
else if (prompt.startsWith('Identifie')) console.log(JSON.stringify({files}));
else if (prompt.startsWith('Propose') && prompt.includes('Corrige la proposition existante')) {
  const context = JSON.parse(prompt.split('\\n\\n').at(-1));
  const web = context.fichiers.find(file => file.repo === files[0].repo);
  if (web?.content !== '# Updated\\n') throw new Error('La correction doit repartir de la proposition relue.');
  console.log(JSON.stringify({summary:'Correction ciblée',changes:[{...files[0],content:web.content + 'Correction ciblée.\\n'}]}));
}
else if (prompt.startsWith('Propose')) console.log('Voici :\\n' + JSON.stringify({summary:'Two repository changes',changes:files.map(file=>({...file,content:'# Updated\\n'})),lessons:['Le README sert de vitrine.']}));
else if (prompt.startsWith('Tu relis')) console.log(JSON.stringify({verdict:process.env.LOCAL_AI_TEAM_TEST_VERDICT,comment:'Vérifier le cas vide.',lessons:['Le README sert de vitrine.']}));
else if (prompt.startsWith('Sélectionne au plus six')) console.log(JSON.stringify({files:['README.md','../hors-perimetre']}));
else if (prompt.startsWith('Tu discutes directement') && prompt.includes('Crée une issue')) console.log('Voici l’issue.\\n\\n' + String.fromCharCode(96).repeat(3) + 'issue\\n' + JSON.stringify({title:'Documenter le démarrage',body:'Contexte et critères.'}) + '\\n' + String.fromCharCode(96).repeat(3));
else if (prompt.startsWith('Tu discutes directement')) console.log('Impact identifié sur README.md. Conserver la procédure existante.');
else if (prompt.includes('## Proposition 1 : Titre')) console.log([
  '## Proposition 1 : Piste déjà proposée\\n- **Dépôt :** web\\nDéjà ouverte.',
  '## Proposition 2 : Issue du PM\\n- Dépôt : web\\nCritères.',
  '## Proposition 3 : Échec de publication\\nCritères.',
  '## À retenir\\n- Toujours tester le cas vide.',
].join('\\n\\n'));
else console.log('Une proposition de planification.\\n\\n## À retenir\\n- Toujours tester le cas vide.');
`;
    for (const name of ['claude', 'codex', 'copilot']) await writeFile(join(bin, name), cli, { mode: 0o700 });
    await writeFile(join(bin, 'git'), `#!/bin/sh
case " $* " in
  *" ls-remote --refs -- origin "*|*" ls-remote --refs -- https://github.com/acme/web.git "*)
    for ref do :; done
    exec "$LOCAL_AI_TEAM_REAL_GIT" -C "$2" ls-remote --refs . "$ref"
    ;;
  *" fetch --quiet --no-tags origin "*)
    for ref do :; done
    exec "$LOCAL_AI_TEAM_REAL_GIT" -C "$2" -c "$4" fetch --quiet --no-tags "$LOCAL_AI_TEAM_LOCAL_WEB" "$ref"
    ;;
  *" https://github.com/acme/web.git refs/pull/"*) exit 1 ;;
  *" fetch --quiet --no-tags https://github.com/acme/web.git "*|*" fetch --quiet --no-tags -- https://github.com/acme/web.git "*)
    for ref do :; done
    exec "$LOCAL_AI_TEAM_REAL_GIT" -C "$2" fetch --quiet --no-tags "$LOCAL_AI_TEAM_LOCAL_WEB" "$ref"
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
    await writeFile(join(bin, 'docker'), `#!/usr/bin/env node
const fs = await import('node:fs/promises');
const args = process.argv.slice(2);
if (args[0] === 'version' && process.env.LOCAL_AI_TEAM_DOCKER_PAUSED) {
  console.error('Docker Desktop est en pause.');
  process.exitCode = 1;
}
if (args[0] === 'image' && args[1] === 'inspect' && process.env.LOCAL_AI_TEAM_DOCKER_IMAGE_MISSING) {
  console.error('Error response from daemon: No such image: ' + args[2]);
  process.exitCode = 1;
}
if (args[0] === 'run') {
  const mount = args[args.indexOf('--mount') + 1];
  const path = mount.match(/source=(.*),target=/)?.[1];
  const contents = await fs.readFile(path + '/README.md', 'utf8');
  if (!args.includes('--network=none') || !contents.includes('# Updated')) process.exitCode = 1;
  else console.log('Fixture: tests passed');
}
`, { mode: 0o700 });
    await writeFile(join(bin, 'gh'), `#!/usr/bin/env node
let input = '';
for await (const chunk of process.stdin) input += chunk;
const args = process.argv.slice(2);
const endpoint = args.at(-1);
const fs = await import('node:fs/promises');
await fs.appendFile(process.env.LOCAL_AI_TEAM_GITHUB_LOG, JSON.stringify({args,input}) + '\\n');
const sha = process.env.LOCAL_AI_TEAM_PR_SHA;
const auto = process.env.LOCAL_AI_TEAM_AUTONOMY;
if (args[0] === 'pr' && args[1] === 'list') {
  if (args[args.indexOf('--repo') + 1] === 'acme/web' && args[args.indexOf('--state') + 1] === 'open') {
    console.log(JSON.stringify([{ number: 42, title: 'Fixture PR', isDraft: true }]));
  } else {
    console.log('[]');
  }
} else if (endpoint === 'user') {
  console.log('{"login":"fixture"}');
} else if (endpoint === 'repos/acme/web/labels/atelier-proposal') {
  console.log('{"name":"atelier-proposal"}');
} else if (endpoint === 'repos/acme/web/issues' && input && JSON.parse(input).title === 'Échec de publication') {
  console.error('Publication indisponible.');
  process.exitCode = 1;
} else if (endpoint.startsWith('repos/acme/web/issues')) {
  if (auto && endpoint.endsWith('/issues/19')) console.log(JSON.stringify({number:19,title:'Issue autorisée',state:'open',body:'Modifier le README',labels:[{name:'atelier-ready'}]}));
  else if (endpoint.endsWith('/issues/7')) console.log(JSON.stringify({number:7,title:'Issue du PM',state:'open',body:'Modifier le README'}));
  else if (auto && endpoint.endsWith('/issues/23')) console.log(JSON.stringify({number:23,title:'Issue non assignée',state:'open',body:'Modifier le README',author_association:'COLLABORATOR',
    assignees: process.env.LOCAL_AI_TEAM_ISSUE_ASSIGNED ? [{login:'dev'}] : []}));
  else if (auto && endpoint.includes('assignee=none')) {
    const issue = {title:'Issue du backlog',state:'open',body:'Modifier le README',author_association:'COLLABORATOR'};
    // Issue 25 comes first but its author has no rights on the repository: the workflow skips it.
    console.log(JSON.stringify([[{...issue,number:25,author_association:'NONE'},{...issue,number:20,pull_request:{}},{...issue,number:21,assignees:[{login:'dev'}]},
      {...issue,number:22,labels:[{name:'atelier-proposal'}]},{...issue,number:23},{...issue,number:24,locked:true}]]));
  }
  else if (auto && endpoint.includes('labels=atelier-ready')) console.log(JSON.stringify([[{number:19,title:'Issue autorisée',state:'open',body:'Modifier le README',labels:[{name:'atelier-ready'}]}]]));
  else if (input) console.log('{"html_url":"https://github.com/acme/web/issues/7"}');
  else if (args.includes('--paginate')) console.log('[[]]');
  else console.log('[{"number":3,"title":"Piste déjà proposée","labels":[]}]');
} else if (auto && endpoint === 'repos/acme/web') {
  console.log('{"default_branch":"main"}');
} else if (auto && endpoint.includes('/check-runs?')) {
  const gate = process.env.LOCAL_AI_TEAM_CI_GATE;
  if (gate) {
    await fs.writeFile(gate + '.started', '');
    while (!(await fs.stat(gate).catch(() => null))) await new Promise(resolve => setTimeout(resolve, 30));
  }
  const ci = process.env.LOCAL_AI_TEAM_CI;
  console.log(JSON.stringify([{check_runs:[{name:'tests',status:ci === 'pending' ? 'in_progress' : 'completed',conclusion:ci}]}]));
} else if (auto && args[0] === 'pr' && args[1] === 'view') {
  console.log(JSON.stringify({headRefOid:sha,mergeStateStatus:'CLEAN',reviewDecision:process.env.LOCAL_AI_TEAM_REVIEW_DECISION || 'APPROVED'}));
} else if (auto && endpoint.endsWith('/pulls/12/merge') && args.includes('PUT')) {
  console.log(JSON.stringify({merged:JSON.parse(input).sha===sha,sha:'b'.repeat(40)}));
} else if (auto && endpoint.endsWith('/pulls/12')) {
  const merged = process.env.LOCAL_AI_TEAM_MERGED;
  console.log(JSON.stringify({head:{sha,repo:{full_name:'acme/web'}},base:{ref:'main'},state:merged || process.env.LOCAL_AI_TEAM_PR_CLOSED ? 'closed' : 'open',
    merged_at:merged, merge_commit_sha:process.env.LOCAL_AI_TEAM_BASE_web,draft:false}));
} else if (endpoint.startsWith('repos/acme/') && endpoint.endsWith('/branches/main')) {
  const repo = endpoint.split('/')[2];
  console.log(JSON.stringify({protected:true,commit:{sha:process.env['LOCAL_AI_TEAM_BASE_' + repo]}}));
} else if (endpoint.includes('/pulls?')) {
  console.log('[]');
} else if (endpoint.endsWith('/pulls') && input) {
  const repo = endpoint.split('/')[2];
  if (repo === process.env.LOCAL_AI_TEAM_FAIL_DRAFT) {
    console.error('Échec réseau simulé.');
    process.exitCode = 1;
  } else console.log(JSON.stringify({html_url:'https://github.com/acme/'+repo+'/pull/12'}));
} else if (endpoint.endsWith('/reviews')) {
  if (input) console.log(JSON.stringify({html_url:'https://github.com/acme/web/pull/42#pullrequestreview-123'}));
  else console.log('[[]]');
} else if (args.includes('Accept: application/vnd.github.diff')) {
  console.log('diff --git a/README.md b/README.md\\n-# Original\\n+# Updated');
} else if (endpoint.endsWith('/pulls/42')) {
  console.log(JSON.stringify({head:{sha},state:'open',title:'Fixture PR',body:'Ancien échec : npm check',html_url:'https://github.com/acme/web/pull/42'}));
} else process.exitCode = 1;
`, { mode: 0o700 });
    const { server, tick } = await import('../server.mjs');
    function request(url, payload) {
      return new Promise(resolveResponse => {
        const req = Readable.from(payload ? [JSON.stringify(payload)] : []);
        Object.assign(req, { method: payload ? 'POST' : 'GET', url, headers: {
          host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json',
        } });
        const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolveResponse([this.status, body]); } };
        server.emit('request', req, res);
      });
    }
    async function action(payload, expected = 200) {
      const [status, body] = await request('/api/action', payload);
      assert.equal(status, expected, body);
      return JSON.parse(body);
    }
    async function state() {
      return JSON.parse((await request('/api/state'))[1]);
    }
    const { id: project } = await action({ action: 'project', name: 'Fixture' });
    const update = (kind, fields, expected) => action({ action: kind, project, ...fields }, expected);
    const originals = [];
    for (const name of ['web', 'api']) {
      const path = join(tmp, name);
      await mkdir(path);
      const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
      git('init', '-q', '-b', 'main');
      await writeFile(join(path, 'README.md'), '# Original\n');
      git('add', 'README.md');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
      git('remote', 'add', 'origin', 'https://github.com/acme/' + name + '.git');
      await update('repo', { name, path });
      process.env['LOCAL_AI_TEAM_REPO_' + name] = (await state()).repos.find(repo => repo.project === project && repo.name === name).id;
      process.env['LOCAL_AI_TEAM_BASE_' + name] = git('rev-parse', 'HEAD');
      if (name === 'web') process.env.LOCAL_AI_TEAM_LOCAL_WEB = path;
      originals.push({ path, git, head: git('rev-parse', 'HEAD') });
    }
    await update('agent', { name: 'Développeur', role: 'Dev', cli: 'claude', model: 'sonnet' });
    await update('agent', { name: 'Tech lead', role: 'TL', cli: 'copilot', model: 'auto', githubBacklog: 'on', createIssues: 'on',
      repoScope: 'selected', ['repo:' + process.env.LOCAL_AI_TEAM_REPO_web]: 'on', ['repo:' + process.env.LOCAL_AI_TEAM_REPO_api]: 'on' });
    const [developer, reviewer] = (await state()).agents.filter(agent => agent.project === project);
    const agent = reviewer.id;
    await update('schedule', { agent, title: 'Explorer', model: 'gpt-5.4', day: 'daily', time: '00:00', active: 'on' });
    const schedule = (await state()).schedules.find(item => item.project === project);
    await update('scheduleNow', { id: schedule.id });
    const completed = predicate => waitFor(state, predicate);
    const analyzed = await completed(current => current.runs.some(run => run.project === project && ['done', 'failed'].includes(run.status)));
    const firstAnalysis = analyzed.runs.find(run => run.project === project);
    assert.equal(firstAnalysis.status, 'done', firstAnalysis.error);
    let config = await state();
    assert.equal(config.schedules.find(item => item.id === schedule.id).lastSlot, null);
    assert.equal(config.runs.find(run => run.project === project).model, 'gpt-5.4');
    assert.equal(config.runs.find(run => run.project === project).trigger, 'Manuel');
    const proposal = config.inbox.find(item => item.project === project);
    assert.deepEqual(proposal.issueDrafts.map(draft => draft.title), ['Piste déjà proposée', 'Issue du PM']);
    const [existing, keep] = proposal.issueDrafts;
    assert.equal(existing.url, 'https://github.com/acme/web/issues/3');
    assert.deepEqual(proposal.recoverableProposals, [{ number: '3', title: 'Échec de publication' }]);
    const recover = () => update('recoverDraft', { id: proposal.id, repo: process.env.LOCAL_AI_TEAM_REPO_web, number: '3' });
    const beforeRecovery = await readFile(githubLog, 'utf8');
    await recover();
    assert.equal(await readFile(githubLog, 'utf8'), beforeRecovery);
    const recovered = (await state()).inbox.find(item => item.id === proposal.id);
    const discard = recovered.issueDrafts[2];
    assert.equal(discard.text, 'Critères.');
    assert.deepEqual(recovered.recoverableProposals, []);
    await update('recoverDraft', { id: proposal.id, repo: process.env.LOCAL_AI_TEAM_REPO_web, number: '3' }, 400);
    const decide = (draft, status, expected) => update('draftDecision', { id: proposal.id, draft: draft.id, status }, expected);
    const githubBeforeDecision = await readFile(githubLog, 'utf8');
    await decide(keep, 'saved');
    await decide(discard, 'dismissed');
    assert.equal(await readFile(githubLog, 'utf8'), githubBeforeDecision);
    await decide(keep, 'accepted');
    await decide(keep, 'accepted', 400);
    const triaged = (await state()).inbox.find(item => item.id === proposal.id);
    assert.equal(triaged.issueDrafts[1].url, 'https://github.com/acme/web/issues/7');
    assert.equal(triaged.issueDrafts[2].status, 'dismissed');
    assert.equal(triaged.status, 'pending');
    const creations = (await readFile(githubLog, 'utf8')).trim().split('\n').map(JSON.parse)
      .filter(call => call.input && call.args.at(-1) === 'repos/acme/web/issues').map(call => JSON.parse(call.input));
    assert.deepEqual(creations.map(issue => issue.title), ['Issue du PM']);
    assert.deepEqual(creations[0].labels, ['atelier-proposal']);
    const lesson = config.lessons.find(item => item.project === project);
    assert.equal(lesson.text, 'Toujours tester le cas vide.');
    assert.equal(lesson.status, 'pending');
    await update('lesson', { id: lesson.id, status: 'accepted' });
    await update('publishIssue', { id: proposal.id, repo: process.env.LOCAL_AI_TEAM_REPO_web, approved: 'on', title: 'Une piste', text: 'Description' }, 400);
    await update('decision', { id: proposal.id, status: 'accepted' });
    await update('publishIssue', { id: proposal.id, repo: process.env.LOCAL_AI_TEAM_REPO_web, approved: 'on', title: 'Une piste', text: 'Description' });
    assert.equal((await state()).inbox.find(item => item.id === proposal.id).issue.url, 'https://github.com/acme/web/issues/7');

    const notes = 'Toujours documenter les nouvelles options.';
    await update('memory', { text: notes });
    assert.equal((await state()).memories, undefined);
    assert.deepEqual(JSON.parse((await request('/api/memory?project=' + project))[1]), { notes: notes + '\n' });
    const scopedLesson = 'Conserver les exemples minimaux.';
    await update('lessonPropose', { repo: process.env.LOCAL_AI_TEAM_REPO_web, text: scopedLesson, files: ['README.md'] });
    await update('lesson', { id: (await state()).lessons.find(item => item.text === scopedLesson).id, status: 'accepted' });
    await update('lessonAdd', { text: 'Modifier les deux dépôts avec précaution.' });
    await update('repoTest', { id: process.env.LOCAL_AI_TEAM_REPO_web, mode: 'local', command: 'test -f README.md' });
    process.env.LOCAL_AI_TEAM_TEST_VERDICT = 'changes';
    const { id } = await update('task', { kind: 'code', title: 'Modifier les deux dépôts', developer: developer.id, reviewer: agent,
      devModel: 'opus', reviewModel: 'gpt-5.4', autoFix: 'off',
      ['repo:' + process.env.LOCAL_AI_TEAM_REPO_web]: 'on', ['repo:' + process.env.LOCAL_AI_TEAM_REPO_api]: 'on' });
    const getTask = current => current.tasks.find(task => task.id === id);
    const taskDetails = async () => JSON.parse((await request('/api/task?project=' + project + '&id=' + id))[1]);
    config = await completed(current => !['building', 'testing', 'reviewing'].includes(getTask(current).status));
    let task = getTask(config);
    assert.equal(task.status, 'changes', task.error);
    assert.equal(task.patches.length, 2);
    await update('taskCompare', { id, developer: agent, reviewer: developer.id }, 400);
    assert.equal(task.patches[0].diff, undefined);
    assert.equal(task.tests[0].output, undefined);
    assert.match((await taskDetails()).patches[0].diff, /\+# Updated/);
    const patchUrl = '/api/patch?task=' + id + '&repo=' + task.patches[0].id + '&sha=' + task.patches[0].sha;
    assert.equal((await request(patchUrl))[0], 200);
    for (const original of originals) {
      assert.equal(original.git('rev-parse', 'HEAD'), original.head);
      assert.equal(original.git('status', '--porcelain'), '');
    }
    await update('taskPublish', { id, revision: task.candidate, approved: 'on', text: 'PR' }, 400);
    process.env.LOCAL_AI_TEAM_TEST_VERDICT = 'ready';
    await update('taskRetry', { id });
    task = getTask(await completed(current => getTask(current).status === 'ready' || getTask(current).status === 'failed'));
    assert.equal(task.status, 'ready', task.error);
    assert.equal(task.attempt, 2);
    assert.equal(task.patches.length, 2);
    const details = await taskDetails();
    assert.match(details.patches.find(patch => patch.id === process.env.LOCAL_AI_TEAM_REPO_web).diff, /\+Correction ciblée/);
    assert.match(details.patches.find(patch => patch.id === process.env.LOCAL_AI_TEAM_REPO_api).diff, /\+# Updated/);
    await update('taskPublish', { id, revision: 'ancienne-révision', approved: 'on', text: 'PR' }, 400);
    await update('taskPublish', { id, revision: task.candidate, text: 'PR' }, 400);
    const manualWorkflow = { mode: 'manual', developer: developer.id, reviewer: agent };
    await update('autonomy', { ...manualWorkflow, ['branch:' + process.env.LOCAL_AI_TEAM_REPO_web]: 'main',
      ['branch:' + process.env.LOCAL_AI_TEAM_REPO_api]: 'main' });
    process.env.LOCAL_AI_TEAM_FAIL_DRAFT = 'api';
    await update('taskPublish', { id, revision: task.candidate, approved: 'on', text: 'PR validée' }, 400);
    assert.equal(Object.keys(getTask(await state()).publication.links).length, 1);
    delete process.env.LOCAL_AI_TEAM_FAIL_DRAFT;
    await update('taskPublish', { id, revision: task.candidate, approved: 'on', text: 'PR validée' });
    assert.equal(Object.keys(getTask(await state()).publication.links).length, 2);
    await update('autonomy', manualWorkflow);
    // Once published, the bare revision repositories are no longer needed on disk.
    const revisionDirs = getTask(await state()).patches.map(patch => dirname(patch.path));
    assert.equal(revisionDirs.length, 2);
    await waitFor(async () => revisionDirs.every(dir => !existsSync(dir)), Boolean);
    const pushes = await readFile(pushLog, 'utf8');
    assert.equal(pushes.match(/github.com\/acme\/web\.git/g).length, 1);

    const testedHead = task.patches[0].sha;
    process.env.LOCAL_AI_TEAM_PR_SHA = testedHead;
    const { pulls } = await update('openPullRequests', { repo: process.env.LOCAL_AI_TEAM_REPO_web });
    assert.deepEqual(pulls, [{ number: 42, title: 'Fixture PR', isDraft: true }]);
    assert.deepEqual(await update('openPullRequests', { repo: process.env.LOCAL_AI_TEAM_REPO_api }), { pulls: [] });
    await update('openPullRequests', { repo: 'missing' }, 400);
    const { id: pullId } = await update('task', { kind: 'pull', number: String(pulls[0].number), repo: process.env.LOCAL_AI_TEAM_REPO_web, reviewer: agent });
    const getPull = current => current.tasks.find(item => item.id === pullId);
    const pull = getPull(await completed(current => getPull(current).status !== 'reviewing'));
    assert.equal(pull.status, 'ready', pull.error);
    assert.equal(pull.tests[0].sha, testedHead);
    assert.equal(pull.tests[0].state, 'passed');
    process.env.LOCAL_AI_TEAM_PR_SHA = 'a'.repeat(40);
    await update('taskPublish', { id: pullId, revision: pull.pull.sha, approved: 'on', text: 'Commentaire validé.' }, 400);
    const refusals = (await readFile(githubLog, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(refusals.filter(call => call.input && call.args.at(-1).endsWith('/reviews')).length, 0);
    process.env.LOCAL_AI_TEAM_PR_SHA = testedHead;
    await update('taskPublish', { id: pullId, revision: pull.pull.sha, approved: 'on', text: 'Commentaire validé.' });
    const published = getPull(await state());
    assert.equal(published.publication.state, 'done');
    const send = (await readFile(githubLog, 'utf8')).trim().split('\n').map(JSON.parse).find(call => call.input && call.args.at(-1).endsWith('/reviews'));
    assert.equal(JSON.parse(send.input).commit_id, testedHead);
    assert.equal(JSON.parse(send.input).event, 'COMMENT');
    const modelCalls = (await readFile(modelLog, 'utf8')).trim().split('\n').map(JSON.parse);
    const missionPrompts = modelCalls.map(call => call.prompt).filter(prompt => prompt.includes('"mission":"Modifier les deux dépôts"'));
    for (const prompt of [
      missionPrompts.find(prompt => prompt.startsWith('Tu relis')),
      missionPrompts.find(prompt => prompt.startsWith('Identifie') && prompt.includes('Corrige la proposition existante')),
    ]) {
      assert.ok(prompt);
      assert.equal(JSON.parse(prompt.split('\n\n').at(-1)).mémoire.leçons[0], scopedLesson);
    }
    const prReview = JSON.parse(modelCalls.findLast(call => call.prompt.startsWith('Tu relis')).prompt.split('\n\n').at(-1));
    assert.equal(prReview.descriptionPR, 'Ancien échec : npm check');
    assert.equal(prReview.tests[0].sha, testedHead);
    assert.equal(prReview.tests[0].state, 'passed');
    assert.ok(modelCalls.some(call => call.cli === 'claude' && call.model === 'opus' && call.prompt.includes('Toujours documenter')));
    // Validated lessons and the team journal reach the next missions.
    assert.ok(modelCalls.some(call => call.prompt.startsWith('Propose') && call.prompt.includes('Toujours tester le cas vide') && call.prompt.includes('Proposition « Explorer » retenue')));
    // The mission keeps what memory its agents received; the trace itself never reaches a prompt.
    const traced = (await taskDetails()).memoryUsed;
    assert.ok(traced.lessons.some(item => item.text === 'Toujours tester le cas vide.' && item.id));
    assert.ok(traced.journal.some(item => item.title.includes('Explorer')));
    assert.ok(modelCalls.every(call => !call.prompt.includes('"picks"') && !call.prompt.includes('"matched"')));
    assert.equal((await state()).tasks.find(item => item.id === id).memoryUsed, undefined, 'la trace reste dans le détail de la mission');
    const memory = await state();
    assert.equal(memory.lessons.filter(item => item.project === project && item.text === 'Le README sert de vitrine.').length, 1);
    assert.equal(memory.lessons.find(item => item.project === project && item.text === 'Le README sert de vitrine.').agent, developer.id);
    const kinds = new Set(memory.journal.filter(item => item.project === project).map(item => item.kind));
    for (const kind of ['analysis', 'decision', 'issue', 'mission', 'publication', 'review', 'lesson']) assert.ok(kinds.has(kind), kind);
    assert.match(await readFile(join(data, project + '-journal.md'), 'utf8'), /PR publiée pour « Modifier les deux dépôts »/);
    assert.ok(modelCalls.some(call => call.cli === 'copilot' && call.model === 'gpt-5.4' && call.prompt.includes('Piste déjà proposée')));

    // A due schedule runs once even when the scheduler checks it again.
    const tomorrow = new Date(Date.now() + 86_400_000);
    tick(tomorrow);
    tick(tomorrow);
    await completed(current => current.runs.some(run => run.project === project && run.trigger === 'Planifié' && run.status === 'done'));
    tick(tomorrow);
    assert.equal((await state()).runs.filter(run => run.project === project).length, 2);
    await completed(current => current.runs.every(run => run.status !== 'running'));

    // The worker fetches the issue branch from a real local Git remote in this fixture.
    const repoId = process.env.LOCAL_AI_TEAM_REPO_web;
    const policy = { mode: 'merge', label: 'atelier-ready', developer: developer.id, reviewer: agent, ['repo:' + repoId]: 'on', ['branch:' + repoId]: 'main', confirmMerge: 'on' };
    await update('autonomy', { ...policy, label: 'atelier-proposal' }, 400);
    await update('autonomy', policy, 400);
    await update('repoTest', { id: repoId, image: 'node:22-bookworm', command: 'npm test', checks: 'tests' });
    const originalEngine = process.env.LOCAL_AI_TEAM_CONTAINER_ENGINE;
    process.env.LOCAL_AI_TEAM_CONTAINER_ENGINE = 'docker';
    process.env.LOCAL_AI_TEAM_DOCKER_PAUSED = '1';
    const { id: pausedId } = await update('task', { kind: 'code', title: 'Relancer le moteur de test', developer: developer.id,
      reviewer: agent, autoFix: 'on', ['repo:' + repoId]: 'on', ['repo:' + process.env.LOCAL_AI_TEAM_REPO_api]: 'on' });
    const pausedTask = current => current.tasks.find(task => task.id === pausedId);
    const blocked = pausedTask(await completed(current => ['changes', 'failed'].includes(pausedTask(current).status)));
    assert.equal(blocked.status, 'changes', blocked.error);
    assert.equal(blocked.attempt, 1);
    assert.equal(blocked.autoFixUsed, false);
    assert.equal(blocked.retryTests, true);
    assert.equal(blocked.tests[0].infrastructure, true);
    delete process.env.LOCAL_AI_TEAM_DOCKER_PAUSED;
    process.env.LOCAL_AI_TEAM_DOCKER_IMAGE_MISSING = '1';
    await update('taskRetry', { id: pausedId });
    const missingImage = pausedTask(await completed(current => ['changes', 'failed'].includes(pausedTask(current).status)));
    assert.equal(missingImage.status, 'changes', missingImage.error);
    assert.equal(missingImage.attempt, 2);
    assert.equal(missingImage.autoFixUsed, false);
    assert.equal(missingImage.retryTests, true);
    assert.equal(missingImage.tests[0].infrastructure, true);
    assert.match(missingImage.tests[0].note, /docker pull node:22-bookworm/);
    assert.deepEqual(missingImage.patches, blocked.patches);
    await update('repoTest', { id: repoId, mode: 'local', command: 'test "$(cat README.md)" = "# Updated"', checks: 'tests' });
    await update('taskRetry', { id: pausedId });
    const resumed = pausedTask(await completed(current => ['ready', 'failed'].includes(pausedTask(current).status)));
    assert.equal(resumed.status, 'ready', resumed.error);
    assert.equal(resumed.tests[0].state, 'passed');
    assert.equal(resumed.tests[0].mode, 'local');
    assert.equal(resumed.manualRetries, 0);
    assert.equal(resumed.interventions, 2);
    assert.equal(resumed.tests[0].image, undefined);
    assert.deepEqual(resumed.patches, blocked.patches);
    assert.deepEqual(resumed.review, blocked.review);
    const pausedPrompts = (await readFile(modelLog, 'utf8')).trim().split('\n').map(JSON.parse)
      .filter(call => call.prompt.includes('Relancer le moteur de test'));
    assert.ok(pausedPrompts.some(call => call.prompt.includes('Corrige cette erreur de sélection')));
    assert.equal(pausedPrompts.filter(call => call.prompt.startsWith('Propose')).length, 1);
    assert.equal(pausedPrompts.filter(call => call.prompt.startsWith('Tu relis')).length, 1);
    delete process.env.LOCAL_AI_TEAM_DOCKER_IMAGE_MISSING;
    await update('repoTest', { id: repoId, image: 'node:22-bookworm', command: 'npm test', checks: 'tests' });
    if (originalEngine === undefined) delete process.env.LOCAL_AI_TEAM_CONTAINER_ENGINE;
    else process.env.LOCAL_AI_TEAM_CONTAINER_ENGINE = originalEngine;

    process.env.LOCAL_AI_TEAM_AUTONOMY = '1';
    await update('autonomy', policy);
    await update('autonomyNow');
    const autoTask = current => current.tasks.find(task => task.automatic?.mode === 'merge');
    await completed(current => autoTask(current)?.status === 'ready' || autoTask(current)?.status === 'failed');
    let autonomous = autoTask(await state());
    assert.equal(autonomous.status, 'ready', autonomous.error);
    assert.equal(autonomous.issue.number, 19);
    assert.equal(autonomous.tests[0].state, 'passed', autonomous.tests[0].output);
    process.env.LOCAL_AI_TEAM_PR_SHA = autonomous.patches[0].sha;
    process.env.LOCAL_AI_TEAM_CI = 'pending';
    await update('autonomyNow');
    autonomous = autoTask(await state());
    assert.equal(autonomous.automatic.stage, 'waiting', autonomous.error);
    assert.equal(autonomous.publication.draft, false);
    assert.equal(autonomous.publication.links[repoId], 'https://github.com/acme/web/pull/12');
    assert.equal((await readFile(githubLog, 'utf8')).includes('/pulls/12/merge'), false);
    const checkGate = join(tmp, 'release-checks');
    process.env.LOCAL_AI_TEAM_CI_GATE = checkGate;
    process.env.LOCAL_AI_TEAM_CI = 'success';
    const inFlight = update('autonomyNow');
    try {
      await waitFor(() => existsSync(checkGate + '.started'), Boolean);
      await update('cancelDecision', { kind: 'mission', id: autonomous.id }, 400);
      await update('autonomyPause');
    } finally {
      await writeFile(checkGate, '');
      await inFlight;
      delete process.env.LOCAL_AI_TEAM_CI_GATE;
    }
    assert.equal(autoTask(await state()).automatic.stage, 'waiting');
    assert.equal((await readFile(githubLog, 'utf8')).includes('/pulls/12/merge'), false);
    await update('autonomyPause');
    process.env.LOCAL_AI_TEAM_CI = 'failure';
    await update('autonomyNow');
    assert.equal(autoTask(await state()).automatic.stage, 'blocked');
    assert.equal((await readFile(githubLog, 'utf8')).includes('/pulls/12/merge'), false);
    await update('autonomyPause');
    process.env.LOCAL_AI_TEAM_CI = 'success';
    await update('autonomyNow', {}, 400);
    await update('autonomyPause');
    process.env.LOCAL_AI_TEAM_REVIEW_DECISION = 'REVIEW_REQUIRED';
    await update('autonomyRetry', { id: autonomous.id });
    const awaitingReview = await state();
    assert.equal(autoTask(awaitingReview).automatic.stage, 'waiting');
    assert.equal(awaitingReview.journal.some(item => item.kind === 'merge'), false);
    assert.equal((await readFile(githubLog, 'utf8')).includes('/pulls/12/merge'), false);

    process.env.LOCAL_AI_TEAM_REVIEW_DECISION = 'CHANGES_REQUESTED';
    await update('autonomyNow');
    assert.equal(autoTask(await state()).automatic.stage, 'blocked');
    assert.equal((await readFile(githubLog, 'utf8')).includes('/pulls/12/merge'), false);

    delete process.env.LOCAL_AI_TEAM_REVIEW_DECISION;
    await update('autonomyRetry', { id: autonomous.id });
    autonomous = autoTask(await state());
    assert.equal(autonomous.automatic.stage, 'merged', autonomous.automatic.detail);
    assert.equal((await state()).journal.filter(item => item.kind === 'merge').length, 1);
    await update('autonomyNow');
    assert.equal((await state()).tasks.filter(task => task.issue?.number === 19).length, 1);
    assert.equal((await readFile(githubLog, 'utf8')).match(/\/pulls\/12\/merge/g).length, 1);

    await update('autonomy', { ...policy, mode: 'draft', issueSource: 'unassigned' });
    await update('autonomyNow');
    const backlogTask = current => current.tasks.find(task => task.issue?.number === 23);
    const backlog = backlogTask(await completed(current => ['ready', 'failed'].includes(backlogTask(current)?.status)));
    assert.equal(backlog.status, 'ready', backlog.error);
    assert.equal(backlog.automatic.label, undefined);
    // In the draft workflow the developer opens the pull request during the mission.
    assert.equal(backlog.publication?.early, true);
    assert.match(backlog.publication.links[repoId], /\/pull\/12$/);
    assert.match(backlog.publication.text, /Closes #23/);
    await update('autonomyNow');
    assert.equal((await state()).tasks.filter(task => [20, 21, 22, 23, 24, 25].includes(task.issue?.number)).length, 1);
    await update('autonomy', policy);

    const first = await update('run', { agent, title: 'Occuper le relecteur', instructions: 'ATTENDRE_LE_SIGNAL' });
    await update('schedule', { agent, title: 'Sans horaire', day: 'available', active: 'on' });
    let queuedState = await state();
    const flexible = queuedState.schedules.find(schedule => schedule.title === 'Sans horaire');
    const queued = queuedState.runs.find(run => run.scheduleId === flexible.id);
    assert.equal(queued.status, 'queued');
    assert.equal(flexible.time, null);
    assert.equal((await update('scheduleNow', { id: flexible.id })).id, queued.id);
    const reviewWhileBusy = await update('task', { kind: 'pull', number: '42', repo: repoId, reviewer: agent });
    queuedState = await state();
    assert.equal(queuedState.tasks.find(task => task.id === reviewWhileBusy.id).status, 'queued');
    assert.equal(queuedState.runs.find(run => run.id === first.id).status, 'running');
    await update('toggle', { id: flexible.id });
    tick(new Date(tomorrow.getTime() + 86_400_000));
    await update('toggle', { id: schedule.id });
    const recurring = (await state()).runs.find(run => run.scheduleId === schedule.id && run.status === 'queued');
    assert.ok(recurring);
    const manual = await update('scheduleNow', { id: schedule.id });
    assert.notEqual(manual.id, recurring.id);
    await writeFile(process.env.LOCAL_AI_TEAM_QUEUE_RELEASE, 'continue');
    queuedState = await completed(current => current.runs.find(run => run.id === manual.id).status === 'done');
    assert.equal(queuedState.schedules.find(item => item.id === schedule.id).active, false);
    assert.equal(queuedState.runs.find(run => run.id === recurring.id).status, 'queued');
    queuedState = await completed(current => current.tasks.find(task => task.id === reviewWhileBusy.id).status === 'ready');
    assert.equal(queuedState.runs.find(run => run.id === queued.id).status, 'queued');
    await update('toggle', { id: flexible.id });
    queuedState = await completed(current => current.runs.find(run => run.id === queued.id).status === 'done');
    assert.equal(queuedState.schedules.find(schedule => schedule.id === flexible.id).active, false);
    tick();
    assert.equal((await state()).runs.filter(run => run.scheduleId === flexible.id).length, 1);

    await update('lesson', { id: lesson.id, status: 'dismissed' });
    const followUp = await update('run', { agent, title: 'Vérifier la mémoire après retrait' });
    await completed(current => current.runs.find(run => run.id === followUp.id).status === 'done');
    const followUpCall = (await readFile(modelLog, 'utf8')).trim().split('\n').map(JSON.parse)
      .findLast(call => call.prompt.startsWith('Tu es membre') && call.prompt.includes('Vérifier la mémoire après retrait'));
    assert.match(followUpCall.prompt, /Vérifier la mémoire après retrait/);
    assert.doesNotMatch(followUpCall.prompt, /Toujours tester le cas vide/);
    assert.match(await readFile(join(data, project + '-journal.md'), 'utf8'), /Toujours tester le cas vide/);

    const objective = await update('objective', { title: 'Livrer une amélioration', instructions: 'Adapter le README.',
      repo: repoId, developer: developer.id, reviewer: agent, agent, mode: 'manual' });
    await completed(current => current.runs.find(run => run.id === objective.id)?.status === 'done');
    const approve = () => update('objectiveApprove', { id: objective.id, plan: 'Adapter le README et vérifier le diff.' });
    const [approved, duplicate] = await Promise.all([approve(), approve()]);
    assert.equal(approved.id, duplicate.id);
    const delivered = await completed(current => current.tasks.find(task => task.id === approved.id)?.status === 'ready');
    const mission = delivered.tasks.find(task => task.id === approved.id);
    assert.equal(mission.objectiveId, objective.id);
    assert.ok(mission.events.some(event => event.label === 'Revue'));
    assert.equal(mission.publication, undefined);

    await update('agent', { name: 'PM', role: 'Product Manager', cli: 'codex' });
    const pmAgent = (await state()).agents.find(member => member.name === 'PM');
    assert.ok(pmAgent);
    const initialGithubLog = await readFile(githubLog, 'utf8');
    const thread = await update('discussionSend', { agent: pmAgent.id, repo: repoId, message: 'Analyse l’impact sur le démarrage.' });
    await completed(current => current.runs.find(run => run.id === thread.id)?.status === 'done');
    await update('discussionSend', { id: thread.id, message: 'Garde la compatibilité et prépare une PR.' });
    const discussed = await completed(current => current.runs.filter(run => run.discussion?.id === thread.id && run.status === 'done').length === 2);
    assert.equal(await readFile(githubLog, 'utf8'), initialGithubLog);
    assert.ok(discussed.runs.find(run => run.id === thread.id).discussion.reply.includes('README.md'));
    const replyCall = (await readFile(modelLog, 'utf8')).trim().split('\n').map(JSON.parse)
      .findLast(call => call.prompt.startsWith('Tu discutes directement'));
    assert.match(replyCall.prompt, /Analyse l’impact sur le démarrage/);
    assert.match(replyCall.prompt, /Conserver la procédure existante/);
    assert.match(replyCall.prompt, /"path":"README\.md","content":/);
    assert.doesNotMatch(replyCall.prompt, /hors-perimetre/);
    assert.doesNotMatch(replyCall.prompt, /lecture seule/);
    // An issue asked in the discussion is preparedIssue in the thread; nothing reaches GitHub before the person publishes it there.
    const issueThread = await update('discussionSend', { agent: pmAgent.id, repo: repoId, message: 'Crée une issue pour documenter le démarrage.' });
    const withIssue = await completed(current => current.runs.find(run => run.id === issueThread.id)?.status === 'done');
    const issueTurn = withIssue.runs.find(run => run.id === issueThread.id);
    assert.equal(issueTurn.discussion.reply, 'Voici l’issue.');
    const [preparedIssue] = issueTurn.discussion.issues;
    assert.deepEqual([preparedIssue.title, preparedIssue.repo, preparedIssue.status], ['Documenter le démarrage', repoId, 'draft']);
    assert.ok(!withIssue.inbox.some(item => item.title === 'Documenter le démarrage'));
    assert.equal(await readFile(githubLog, 'utf8'), initialGithubLog);
    await update('discussionIssue', { id: issueThread.id, issue: preparedIssue.id, status: 'dismissed' });
    await update('discussionIssue', { id: issueThread.id, issue: preparedIssue.id, status: 'publish' }, 400);
    await update('discussionIssue', { id: issueThread.id, issue: preparedIssue.id, status: 'draft' });
    await update('discussionIssue', { id: issueThread.id, issue: preparedIssue.id, status: 'publish' });
    const publishedIssue = (await state()).runs.find(run => run.id === issueThread.id).discussion.issues[0];
    assert.equal(publishedIssue.status, 'done');
    assert.equal(publishedIssue.url, 'https://github.com/acme/web/issues/7');
    assert.match(await readFile(githubLog, 'utf8'), /Documenter le démarrage/);
    await update('discussionIssue', { id: issueThread.id, issue: preparedIssue.id, status: 'publish' }, 400);
    await update('discussionRemove', { id: issueThread.id });
    const deliver = () => update('discussionDeliver', { id: thread.id, title: 'Documenter le démarrage',
      repo: repoId, developer: developer.id, reviewer: agent, mode: 'draft' });
    const [draftGoal, sameGoal] = await Promise.all([deliver(), deliver()]);
    assert.equal(draftGoal.id, sameGoal.id);
    const withDraft = await completed(current => current.tasks.some(task =>
      task.objectiveId === draftGoal.id && task.publication?.state === 'done'));
    const draft = withDraft.tasks.find(task => task.objectiveId === draftGoal.id);
    assert.equal(draft.publication.draft, true);
    assert.equal(draft.tests[0].state, 'passed');
    assert.equal(withDraft.runs.find(run => run.id === draftGoal.id).objective.discussionId, thread.id);
    // Removing the discussion keeps the objective prepared from it, with its own copy of the exchange.
    await update('discussionRemove', { id: thread.id });
    const withoutDiscussion = await state();
    assert.ok(!withoutDiscussion.runs.some(run => run.discussion?.id === thread.id));
    const keptGoal = withoutDiscussion.runs.find(run => run.id === draftGoal.id).objective;
    assert.equal(keptGoal.discussionId, undefined);
    assert.ok(keptGoal.discussionContext?.length);

    const onboarding = await action({ action: 'project', name: 'Première équipe', source: 'local', sourcePath: originals[0].path });
    const setup = (kind, fields) => action({ action: kind, project: onboarding.id, ...fields });
    const prepare = () => setup('prepareTeam', { cli: 'codex' });
    const prepared = await Promise.all([prepare(), prepare()]);
    assert.equal(prepared.reduce((total, result) => total + result.added, 0), 2);
    const setupState = await state();
    const members = setupState.agents.filter(item => item.project === onboarding.id);
    assert.deepEqual(members.map(item => item.role).sort(), ['Développeur', 'Tech Lead']);
    const repo = setupState.repos.find(item => item.project === onboarding.id).id;
    const suggestion = await setup('auditSuggestion', { repo });
    const audit = await setup('audit', { ...suggestion, repo, agent: members[1].id });
    const audited = await completed(current => current.runs.find(run => run.id === audit.id)?.status === 'done');
    assert.equal(audited.runs.find(run => run.id === audit.id).auditRepo, repo);
    assert.ok(audited.inbox.some(item => item.run === audit.id));
    assert.equal(audited.tasks.filter(item => item.project === onboarding.id).length, 0);

    await update('autonomy', { ...manualWorkflow, ['branch:' + repoId]: 'main' });
    const launched = await decide(keep, 'launch');
    assert.equal((await decide(keep, 'launch')).id, launched.id);
    const launchedTask = (await completed(current => current.tasks.some(task => task.id === launched.id && task.status === 'ready')))
      .tasks.find(task => task.id === launched.id);
    assert.equal(launchedTask.issue.number, 7);
    assert.equal(launchedTask.publication, undefined);

    const continuous = await update('objective', { title: 'Objectif suivi', instructions: 'Adapter le README.', criterion: 'Le parcours dure moins de dix minutes.',
      repo: repoId, developer: developer.id, reviewer: agent, agent, mode: 'draft' });
    const publishedDelivery = (await completed(current => current.tasks.some(task => task.objectiveId === continuous.id && task.publication?.state === 'done')))
      .tasks.find(task => task.objectiveId === continuous.id);
    const recordResult = (expected = 200) => update('objectiveVerify', { id: continuous.id, task: publishedDelivery.id,
      result: 'continue', verification: 'Le parcours dure encore douze minutes.' }, expected);
    await recordResult(400);
    process.env.LOCAL_AI_TEAM_PR_SHA = publishedDelivery.patches[0].sha;
    process.env.LOCAL_AI_TEAM_MERGED = new Date().toISOString();
    await update('refreshDeliveries');
    const observed = await state();
    assert.equal(observed.tasks.find(task => task.id === publishedDelivery.id).outcomes[repoId].state, 'merged');
    assert.ok(observed.metrics[project].total >= 1);
    assert.ok(observed.metrics[project].unchanged >= 1);
    await recordResult();
    const nextDelivery = await completed(current => current.tasks.filter(task => task.objectiveId === continuous.id && task.publication?.state === 'done').length === 2);
    assert.equal(nextDelivery.runs.find(run => run.id === continuous.id).objective.deliveries[0].verification, 'Le parcours dure encore douze minutes.');
    await recordResult(400);

    await update('repoTest', { id: repoId, mode: 'local', command: 'test -f README.md' });
    const checkedGoal = await update('objective', { title: 'Vérifier le résultat après fusion', instructions: 'Adapter le README.',
      criterion: 'README présent.', criterionCommand: 'test "$LOCAL_AI_TEAM_CRITERION_UNAVAILABLE" != 1 && test -f README.md && printf "README vérifié"',
      repo: repoId, developer: developer.id, reviewer: agent, agent, mode: 'draft' });
    await completed(current => current.tasks.some(task => task.objectiveId === checkedGoal.id && task.publication?.state === 'done'));
    process.env.LOCAL_AI_TEAM_CRITERION_UNAVAILABLE = '1';
    for (let pass = 0; pass < 3; pass++) await update('refreshDeliveries');
    await completed(current => current.runs.some(run => run.id === checkedGoal.id && run.objective.criterionCheck));
    delete process.env.LOCAL_AI_TEAM_CRITERION_UNAVAILABLE;
    await update('objectiveRetryCriterion', { id: checkedGoal.id });
    const checked = await completed(current => current.runs.some(run => run.id === checkedGoal.id && run.objective.completedAt));
    assert.match(checked.runs.find(run => run.id === checkedGoal.id).objective.verification, /README vérifié/);
    delete process.env.LOCAL_AI_TEAM_MERGED;
    process.env.LOCAL_AI_TEAM_PR_CLOSED = '1';
    const closedGoal = await update('objective', { title: 'Remplacer la livraison fermée', instructions: 'Adapter le README.',
      repo: repoId, developer: developer.id, reviewer: agent, agent, mode: 'draft' });
    const closedTask = (await completed(current => current.tasks.some(task => task.objectiveId === closedGoal.id && task.publication?.state === 'done')))
      .tasks.find(task => task.objectiveId === closedGoal.id);
    await update('objectiveReplaceDelivery', { id: closedGoal.id, task: closedTask.id }, 400);
    for (let pass = 0; pass < 3; pass++) await update('refreshDeliveries');
    assert.equal((await state()).tasks.find(task => task.id === closedTask.id).outcomes[repoId].state, 'closed');
    await update('objectiveReplaceDelivery', { id: closedGoal.id, task: closedTask.id, reason: 'Périmètre à revoir.' });
    const restarted = await completed(current => current.tasks.filter(task => task.objectiveId === closedGoal.id).length === 2);
    assert.equal(restarted.runs.find(run => run.id === closedGoal.id).objective.deliveries[0].result, 'closed');
    const metrics = restarted.metrics[project];
    assert.ok(metrics.replaced >= 1 && metrics.blocked >= 1 && metrics.oldestBlockedAt);
    assert.equal(metrics.launched, metrics.replaced + metrics.blocked + metrics.inProgress + metrics.merged);
    await completed(current => current.tasks.filter(task => task.objectiveId === closedGoal.id && task.publication?.state === 'done').length === 2);
    delete process.env.LOCAL_AI_TEAM_PR_CLOSED;

    const toCancel = await update('objective', { title: 'Objectif à annuler', instructions: 'Adapter le README.',
      repo: repoId, developer: developer.id, reviewer: agent, agent, mode: 'manual' });
    await completed(current => current.runs.some(run => run.id === toCancel.id && run.status === 'done'));
    const githubBeforeCancel = await readFile(githubLog, 'utf8');
    await update('cancelDecision', { id: toCancel.id, kind: 'objectif' });
    await update('cancelDecision', { id: launched.id, kind: 'mission' });
    await update('objectiveApprove', { id: toCancel.id }, 400);
    await update('taskRetry', { id: launched.id }, 400);
    await update('taskPublish', { id: launched.id, revision: launchedTask.candidate, approved: 'on', text: 'PR' }, 400);
    const canceled = await state();
    assert.equal(canceled.runs.find(run => run.id === toCancel.id).status, 'canceled');
    assert.equal(canceled.tasks.find(task => task.id === launched.id).status, 'canceled');
    assert.equal(canceled.metrics[project].canceled, 1);
    assert.equal(await readFile(githubLog, 'utf8'), githubBeforeCancel);

    // A quota during the review keeps the patches and test results, then resumes at the review only.
    process.env.LOCAL_AI_TEAM_REVIEW_QUOTA = join(tmp, 'review-quota');
    await writeFile(process.env.LOCAL_AI_TEAM_REVIEW_QUOTA, '');
    process.env.LOCAL_AI_TEAM_TEST_VERDICT = 'ready';
    const prompts = async prefix => (await readFile(modelLog, 'utf8')).trim().split('\n').filter(line => JSON.parse(line).prompt.startsWith(prefix)).length;
    const developmentsBefore = await prompts('Propose');
    const { id: quotaId } = await update('task', { kind: 'code', title: 'Quota pendant la revue', developer: developer.id, reviewer: agent,
      ['repo:' + repoId]: 'on' });
    const quotaTask = current => current.tasks.find(task => task.id === quotaId);
    const quotaPaused = quotaTask(await completed(current => quotaTask(current).waiting || quotaTask(current).status === 'failed'));
    assert.equal(quotaPaused.status, 'queued', quotaPaused.error);
    assert.equal(quotaPaused.resumeReview, true);
    assert.equal(quotaPaused.tests.length, quotaPaused.patches.length);
    assert.equal(await prompts('Propose'), developmentsBefore + 1);
    const reviewsBefore = await prompts('Tu relis');
    assert.equal((await state()).engineQuota[quotaPaused.waiting.engine].until, quotaPaused.waiting.until);
    await update('resumeEngine', { engine: quotaPaused.waiting.engine });
    const afterQuota = quotaTask(await completed(current => !['queued', 'building', 'testing', 'reviewing'].includes(quotaTask(current).status)));
    assert.notEqual(afterQuota.status, 'failed', afterQuota.error);
    assert.ok(afterQuota.review?.comment);
    assert.equal(afterQuota.waiting, null);
    assert.equal(await prompts('Propose'), developmentsBefore + 1, 'la reprise ne refait pas le développement');
    assert.equal(await prompts('Tu relis'), reviewsBefore + 1);
    assert.deepEqual(afterQuota.patches.map(patch => patch.sha), quotaPaused.patches.map(patch => patch.sha));
    delete process.env.LOCAL_AI_TEAM_REVIEW_QUOTA;

    // The twin waits for its own team and starts from the original base even after HEAD moves.
    await update('agent', { name: 'Second développeur', role: 'Dev', cli: 'codex', model: 'gpt-5.4' });
    const secondDeveloper = (await state()).agents.find(item => item.project === project && item.name === 'Second développeur').id;
    const brief = 'Adapter le README pour la comparaison.';
    const original = await update('task', { kind: 'code', title: 'Comparer deux équipes', instructions: brief,
      developer: developer.id, reviewer: agent, ['repo:' + repoId]: 'on' });
    const taskById = (current, id) => current.tasks.find(item => item.id === id);
    const settled = (current, id) => ['ready', 'changes', 'failed'].includes(taskById(current, id)?.status);
    const originalResult = taskById(await completed(current => settled(current, original.id)), original.id);
    assert.equal(originalResult.status, 'ready', originalResult.error);
    await update('taskCompare', { id: original.id, developer: developer.id, reviewer: agent }, 400);

    const release = process.env.LOCAL_AI_TEAM_QUEUE_RELEASE;
    await rm(release);
    const busy = await update('run', { agent: secondDeveloper, title: 'Occuper la seconde équipe', instructions: 'ATTENDRE_LE_SIGNAL' });
    await completed(current => current.runs.some(run => run.id === busy.id && run.status === 'running'));
    const twin = await update('taskCompare', { id: original.id, developer: secondDeveloper, reviewer: developer.id });
    assert.equal(taskById(await state(), twin.id).status, 'queued');
    await update('taskCompare', { id: original.id, developer: secondDeveloper, reviewer: developer.id }, 400);
    originals[0].git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'Avancer la branche');
    assert.notEqual(originals[0].git('rev-parse', 'HEAD'), originalResult.patches[0].base);
    await writeFile(release, 'continue');
    const twinResult = taskById(await completed(current => settled(current, twin.id)), twin.id);
    assert.equal(twinResult.status, 'ready', twinResult.error);
    assert.equal(twinResult.patches[0].base, originalResult.patches[0].base);
    assert.equal(twinResult.instructions, brief);

    const detail = async id => JSON.parse((await request('/api/task?project=' + project + '&id=' + id))[1]);
    const [originalDetail, twinDetail] = await Promise.all([detail(original.id), detail(twin.id)]);
    const variants = originalDetail.comparisonResults;
    assert.equal(originalDetail.comparison.peer, twin.id);
    assert.equal(twinDetail.comparison.peer, original.id);
    assert.deepEqual(twinDetail.comparisonResults, variants);
    assert.deepEqual(variants.map(variant => variant.id), [original.id, twin.id]);
    for (const variant of variants) {
      assert.equal(variant.verdict, 'ready');
      assert.deepEqual(variant.tests, [{ state: 'passed' }]);
      assert.deepEqual(variant.diff, { files: 1, added: 1, removed: 1 });
      assert.ok(variant.calls >= 3 && variant.durationMs > 0);
    }
    const publish = task => ({ id: task.id, revision: task.candidate, approved: 'on', text: 'Variante validée' });
    // Publishing during a review cancels the mission while its CLI still holds both agents.
    const reviewStarted = join(tmp, 'review-started');
    process.env.LOCAL_AI_TEAM_HOLD_REVIEW = reviewStarted;
    await rm(release);
    let reservedRun;
    try {
      await update('taskRetry', { id: original.id });
      await waitFor(async () => existsSync(reviewStarted), Boolean);
      assert.equal(taskById(await state(), original.id).status, 'reviewing');
      reservedRun = await update('run', { agent, title: 'Attendre le relecteur annulé', instructions: 'Examiner le README.' });
      await update('taskPublish', publish(twinResult));
      const duringReview = await state();
      assert.equal(taskById(duringReview, original.id).status, 'canceled');
      assert.equal(duringReview.runs.find(run => run.id === reservedRun.id).status, 'queued');
    } finally {
      delete process.env.LOCAL_AI_TEAM_HOLD_REVIEW;
      await writeFile(release, 'continue');
    }
    await completed(current => current.runs.some(run => run.id === reservedRun.id && run.status === 'done'));
    await update('taskPublish', publish(originalResult), 400);
    const compared = await state();
    assert.equal(taskById(compared, original.id).status, 'canceled');
    assert.equal(taskById(compared, original.id).candidate, null);
    assert.equal(taskById(compared, twin.id).publication.state, 'done');
    assert.ok(compared.journal.some(entry => entry.kind === 'decision' && entry.detail?.includes(twin.id)));
    assert.equal((await detail(original.id)).comparisonResults.find(variant => variant.selected).id, twin.id);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

// A deadline rather than a number of attempts: with the whole suite running in parallel, the first
// analysis alone can take more than three seconds.
async function waitFor(read, predicate) {
  for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
    const value = await read();
    if (predicate(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.fail('Une opération est restée en attente.');
}
