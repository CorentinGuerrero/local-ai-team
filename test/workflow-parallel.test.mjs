import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';

// End to end: two issues of the draft workflow, two developers on different engines and one tech lead.
// The fake engines record when each step starts and ends, so the test sees what ran at the same time.
test('two workflow missions develop at the same time with two developers and share one tech lead for their reviews', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-parallel-'));
  try {
    const data = join(tmp, 'storage');
    const bin = join(tmp, 'bin');
    const events = join(tmp, 'events.log');
    const githubLog = join(tmp, 'github.log');
    const web = join(tmp, 'web');
    const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    await Promise.all([mkdir(bin), mkdir(web)]);
    await Promise.all([writeFile(events, ''), writeFile(githubLog, '')]);
    await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
    Object.assign(process.env, {
      LOCAL_AI_TEAM_DATA_DIR: data, LOCAL_AI_TEAM_EVENTS: events, LOCAL_AI_TEAM_GITHUB_LOG: githubLog, LOCAL_AI_TEAM_REAL_GIT: realGit,
      LOCAL_AI_TEAM_LOCAL_WEB: web, LOCAL_AI_TEAM_GATE: join(tmp, 'gate'), PATH: bin + delimiter + process.env.PATH,
    });

    // Each development waits until the other developer has started too: it only finishes if both run at once.
    await writeFile(join(bin, 'engine'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const fs = await import('node:fs/promises');
const cli = process.argv[1].split('/').at(-1);
const issue = prompt.match(/#(\\d+) ·/)?.[1] || '';
const log = step => fs.appendFile(process.env.LOCAL_AI_TEAM_EVENTS, JSON.stringify({ cli, step, issue, at: Date.now() }) + '\\n');
const files = [{ repo: process.env.LOCAL_AI_TEAM_REPO, path: 'README.md' }];
if (prompt.startsWith('Identifie')) console.log(JSON.stringify({ files }));
else if (prompt.startsWith('Propose')) {
  await log('develop:start');
  await fs.writeFile(process.env.LOCAL_AI_TEAM_GATE + '.' + cli, '');
  const other = cli === 'claude' ? 'codex' : 'claude';
  for (let tries = 0; tries < 200; tries++) {
    if (await fs.access(process.env.LOCAL_AI_TEAM_GATE + '.' + other).then(() => true, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  await log('develop:end');
  console.log(JSON.stringify({ summary: 'Mise à jour du README', changes: files.map(file => ({ ...file, content: '# Updated ' + cli + '\\n' })) }));
} else if (prompt.startsWith('Tu relis')) {
  await log('review:start');
  await new Promise(resolve => setTimeout(resolve, 400));
  await log('review:end');
  console.log(JSON.stringify({ verdict: 'ready', comment: 'Rien à redire.' }));
} else if (prompt.startsWith('Sélectionne au plus six')) console.log(JSON.stringify({ files: ['README.md'] }));
else console.log('{}');
`, { mode: 0o700 });
    for (const name of ['claude', 'codex', 'copilot']) await writeFile(join(bin, name), await readFile(join(bin, 'engine')), { mode: 0o700 });
    await writeFile(join(bin, 'git'), `#!/bin/sh
case " $* " in
  *" ls-remote --refs -- origin "*)
    for ref do :; done
    exec "$LOCAL_AI_TEAM_REAL_GIT" -C "$2" ls-remote --refs . "$ref"
    ;;
  *" fetch --quiet --no-tags origin "*)
    for ref do :; done
    exec "$LOCAL_AI_TEAM_REAL_GIT" -C "$2" -c "$4" fetch --quiet --no-tags "$LOCAL_AI_TEAM_LOCAL_WEB" "$ref"
    ;;
esac
for arg do
  [ "$arg" = push ] && exit 0
done
exec "$LOCAL_AI_TEAM_REAL_GIT" "$@"
`, { mode: 0o700 });
    // GitHub: three labeled issues, pull requests numbered from the issue, everything else accepted.
    await writeFile(join(bin, 'gh'), `#!/usr/bin/env node
let input = '';
for await (const chunk of process.stdin) input += chunk;
const args = process.argv.slice(2);
const endpoint = args.at(-1);
const fs = await import('node:fs/promises');
await fs.appendFile(process.env.LOCAL_AI_TEAM_GITHUB_LOG, JSON.stringify({ args, input }) + '\\n');
const issue = number => ({ number, title: 'Issue ' + number, state: 'open', body: 'Modifier le README', labels: [{ name: 'team-ready' }], author_association: 'OWNER' });
if (endpoint === 'user') console.log('{"login":"fixture"}');
else if (endpoint.includes('labels=team-ready')) console.log(JSON.stringify([[issue(31), issue(32), issue(33)]]));
else if (/issues\\/\\d+$/.test(endpoint)) console.log(JSON.stringify(issue(Number(endpoint.split('/').at(-1)))));
else if (endpoint === 'repos/acme/web') console.log('{"default_branch":"main"}');
else if (endpoint.endsWith('/branches/main')) console.log(JSON.stringify({ protected: true, commit: { sha: process.env.LOCAL_AI_TEAM_BASE } }));
else if (endpoint.includes('/pulls?')) console.log('[]');
else if (endpoint.endsWith('/pulls') && input) {
  const number = JSON.parse(input).body?.match(/Closes #(\\d+)/)?.[1] || '99';
  console.log(JSON.stringify({ html_url: 'https://github.com/acme/web/pull/' + number, number: Number(number) }));
} else if (endpoint.endsWith('/reviews') || endpoint.endsWith('/comments')) console.log(input ? '{"html_url":"https://github.com/acme/web/pull/1#review"}' : '[[]]');
else console.log('{}');
`, { mode: 0o700 });

    const git = (...args) => execFileSync('git', ['-C', web, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    await writeFile(join(web, 'README.md'), '# Original\n');
    git('add', 'README.md');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');
    git('remote', 'add', 'origin', 'https://github.com/acme/web.git');
    process.env.LOCAL_AI_TEAM_BASE = git('rev-parse', 'HEAD');

    const { server } = await import('../server.mjs');
    const request = (url, payload) => new Promise(resolve => {
      const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url,
        headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' } });
      server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolve([this.status, body]); } });
    });
    const state = async () => JSON.parse((await request('/api/state'))[1]);
    const { id: project } = JSON.parse((await request('/api/action', { action: 'project', name: 'Parallèle' }))[1]);
    const act = async (action, fields = {}, expected = 200) => {
      const [status, body] = await request('/api/action', { action, project, ...fields });
      assert.equal(status, expected, body);
      return JSON.parse(body);
    };
    const waitFor = async predicate => {
      for (let attempt = 0; attempt < 400; attempt++) {
        const current = await state();
        if (predicate(current)) return current;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.fail('Les missions ne se sont pas terminées : ' + JSON.stringify((await state()).tasks.map(task => [task.title, task.status, task.error])));
    };

    await act('repo', { name: 'web', path: web });
    const repo = (await state()).repos.find(item => item.project === project).id;
    process.env.LOCAL_AI_TEAM_REPO = repo;
    await act('repoTest', { id: repo, mode: 'local', command: 'test -f README.md' });
    await act('agent', { name: 'Alex', role: 'Développeur', cli: 'claude', model: 'sonnet' });
    await act('agent', { name: 'Kim', role: 'Développeuse', cli: 'codex', model: 'gpt-5.4' });
    await act('agent', { name: 'Lou', role: 'Tech lead', cli: 'copilot', model: 'auto' });
    const agents = Object.fromEntries((await state()).agents.filter(agent => agent.project === project).map(agent => [agent.name, agent.id]));

    await act('autonomy', { mode: 'draft', label: 'team-ready', ['repo:' + repo]: 'on', ['branch:' + repo]: 'main', reviewer: agents.Lou,
      ['developer:' + agents.Alex]: 'on', ['developer:' + agents.Kim]: 'on', parallel: '2' });
    // Two checks take two issues, one per developer; the third waits for a free place.
    await act('autonomyNow');
    await act('autonomyNow');
    await act('autonomyNow');
    const workflow = current => current.tasks.filter(task => task.project === project && task.automatic);
    const taken = workflow(await state());
    assert.deepEqual(taken.map(task => task.issue.number).sort(), [31, 32]);
    assert.deepEqual(taken.map(task => task.developer).sort(), [agents.Alex, agents.Kim].sort());
    assert.ok(taken.every(task => task.reviewer === agents.Lou));
    assert.match(taken.map(task => task.automatic.detail).join(' '), /prise en charge par Alex/);

    const done = await waitFor(current => workflow(current).length === 2 && workflow(current).every(task => !['queued', 'building', 'testing', 'reviewing'].includes(task.status)));
    for (const task of workflow(done)) assert.equal(task.status, 'ready', task.error);
    assert.ok(workflow(done).every(task => !task.awaitingReview));

    const log = (await readFile(events, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const at = (cli, step) => log.find(item => item.cli === cli && item.step === step).at;
    // Both developments were running at the same time.
    assert.ok(at('claude', 'develop:start') < at('codex', 'develop:end') && at('codex', 'develop:start') < at('claude', 'develop:end'), JSON.stringify(log));
    // The tech lead reviewed both, one after the other.
    const reviews = log.filter(item => item.cli === 'copilot');
    assert.deepEqual(reviews.map(item => item.step), ['review:start', 'review:end', 'review:start', 'review:end'], JSON.stringify(log));
    assert.ok(reviews[1].at <= reviews[2].at);

    // A place is free again: the third issue is taken.
    await act('autonomyNow');
    const third = await waitFor(current => workflow(current).some(task => task.issue.number === 33 && !['queued', 'building', 'testing', 'reviewing'].includes(task.status)));
    assert.equal(workflow(third).find(task => task.issue.number === 33).status, 'ready');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
