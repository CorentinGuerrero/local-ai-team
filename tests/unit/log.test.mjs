import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { live } from '../support/live.mjs';

test('events link a request, its mission and its steps across both services, without any content', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lat-log-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'), web = join(dir, 'web');
  await Promise.all([mkdir(bin), mkdir(web)]);
  // The first development succeeds; one whose brief says so fails and quotes a secret in its error.
  await writeFile(join(bin, 'claude'), `#!/usr/bin/env node
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
if (prompt.includes('Mission en panne')) { console.error('Jeton SECRET-panne refusé'); process.exit(1); }
const repo = (await import('node:fs')).readFileSync(new URL('repo', import.meta.url), 'utf8');
if (prompt.startsWith('Identifie')) console.log(JSON.stringify({ files: [{ repo, path: 'README.md' }] }));
else if (prompt.startsWith('Tu relis')) console.log(JSON.stringify({ verdict: 'ready', comment: 'SECRET-revue' }));
else console.log(JSON.stringify({ summary: 'SECRET-résumé', changes: [{ repo, path: 'README.md', content: '# SECRET-code\\n' }] }));
`, { mode: 0o700 });
  await writeFile(join(bin, 'package.json'), '{"type":"module"}\n');
  const git = (...args) => execFileSync('git', ['-C', web, ...args]);
  git('init', '-q', '-b', 'main');
  await writeFile(join(web, 'README.md'), '# Original\n');
  git('add', 'README.md');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial');

  const lines = [];
  t.mock.method(console, 'log', text => lines.push(String(text)));
  t.mock.method(console, 'error', text => lines.push(String(text)));
  const { origin, service, get, ready } = await live(t, { LOCAL_AI_TEAM_LOG_PREFIX: '1', PATH: bin + delimiter + process.env.PATH });
  const events = () => lines.flatMap(line => { const at = line.indexOf('{"time"'); return at < 0 ? [] : [JSON.parse(line.slice(at))]; });
  const act = async (action, fields = {}) => {
    const response = await fetch(origin + '/api/action', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const until = async find => {
    for (let tries = 0; tries < 400; tries++) {
      const found = find();
      if (found) return found;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Événement absent : ' + lines.join('\n'));
  };

  const { id: project } = await act('project', { name: 'SECRET-projet' });
  await act('repo', { project, name: 'web', path: web });
  await act('agent', { project, name: 'Alex', role: 'Développeur', cli: 'claude', model: 'sonnet' });
  await act('agent', { project, name: 'Lou', role: 'Tech lead', cli: 'claude', model: 'sonnet' });
  const state = await (await get('/api/state')).json();
  const [developer, reviewer] = ['Alex', 'Lou'].map(name => state.agents.find(agent => agent.project === project && agent.name === name).id);
  const repo = state.repos.find(item => item.project === project).id;
  await writeFile(join(bin, 'repo'), repo);
  const mission = async title => {
    const { id } = await act('task', { project, kind: 'code', title, instructions: 'SECRET-consigne', developer, reviewer, ['repo:' + repo]: 'on' });
    const end = await until(() => events().find(item => item.event === 'job.end' && item.mission === id));
    return { end, own: events().filter(item => item.mission === id) };
  };

  const { end, own } = await mission('SECRET-titre');
  assert.equal(end.result, 'ready', JSON.stringify(own));
  assert.deepEqual([end.project, end.attempt], [project, 1]);
  assert.deepEqual(own.filter(item => item.event === 'step.end').map(item => [item.step, item.result]),
    ['prepare', 'develop', 'test', 'review', 'publish'].map(step => [step, 'ok']));
  const queued = own.find(item => item.event === 'job.queued');
  const request = await until(() => events().find(item => item.event === 'request.end' && item.request === queued.request));
  assert.deepEqual([request.action, request.result], ['task', 'ok']);
  assert.ok(own.find(item => item.event === 'job.start').waitMs >= 0);
  assert.ok(own.some(item => item.event === 'agent.call' && item.engine === 'claude' && item.model === 'sonnet' && item.result === 'ok'));

  const failed = await mission('Mission en panne');
  assert.equal(failed.end.result, 'failed');
  assert.ok(failed.own.some(item => item.event === 'step.end' && item.result === 'failed' && item.reason === 'error'));

  const { worker } = service;
  worker.kill('SIGKILL');
  await once(worker, 'exit');
  await ready();
  const exit = events().find(item => item.event === 'service.exit');
  assert.deepEqual([exit.role, exit.pid, exit.signal, exit.result], ['worker', worker.pid, 'SIGKILL', 'restarting']);
  assert.equal(events().filter(item => item.event === 'service.ready' && item.role === 'worker').length, 2);
  assert.doesNotMatch(lines.join('\n'), /SECRET/);
});
