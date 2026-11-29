import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';

test('agents, schedules, repositories and projects can be removed without dangling references', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'local-ai-team-manage-'));
  try {
    process.env.LOCAL_AI_TEAM_DATA_DIR = join(tmp, 'storage');
    const { server } = await import('../server.mjs');
    const request = (url, payload) => new Promise(done => {
      const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url, headers: {
        host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json',
      } });
      server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, JSON.parse(body)]); } });
    });
    const state = async () => (await request('/api/state'))[1];
    assert.deepEqual((await state()).projects, []);
    const { id: project } = (await request('/api/action', { action: 'project', name: 'Gestion' }))[1];
    const act = async (fields, expected = 200) => {
      const [status, body] = await request('/api/action', { project, ...fields });
      assert.equal(status, expected, JSON.stringify(body));
      return body;
    };

    const repoPath = join(tmp, 'repo');
    await mkdir(repoPath);
    execFileSync('git', ['-C', repoPath, 'init', '-q']);
    await writeFile(join(repoPath, 'README.md'), '# Repo\n');
    await act({ action: 'repo', name: 'acme/repo', path: repoPath });
    const repo = (await state()).repos.find(item => item.project === project);

    await act({ action: 'agent', name: 'Dev', role: 'Dev', cli: 'claude', timeoutMinutes: '0' }, 400);
    await act({ action: 'agent', name: 'Dev', role: 'Dev', cli: 'claude', timeoutMinutes: '15', repoScope: 'selected', ['repo:' + repo.id]: 'on' });
    const agent = (await state()).agents.find(item => item.project === project);
    assert.equal(agent.timeoutMinutes, 15);
    assert.deepEqual(agent.repoIds, [repo.id]);

    await act({ action: 'schedule', agent: agent.id, title: 'Hebdo', day: '1', time: '09:00' });
    await act({ action: 'schedule', agent: agent.id, title: 'Quotidien', day: 'daily', time: '10:00' });
    const [weekly] = (await state()).schedules.filter(item => item.project === project);
    await act({ action: 'scheduleRemove', id: weekly.id });
    assert.deepEqual((await state()).schedules.filter(item => item.project === project).map(item => item.title), ['Quotidien']);

    // Removing a repository must not widen an agent's scope to every repository.
    await act({ action: 'repoRemove', id: repo.id });
    let current = await state();
    assert.equal(current.repos.some(item => item.id === repo.id), false);
    assert.deepEqual(current.agents.find(item => item.id === agent.id).repoIds, []);

    await act({ action: 'agentRemove', id: agent.id });
    current = await state();
    assert.equal(current.agents.some(item => item.project === project), false);
    assert.equal(current.schedules.some(item => item.project === project), false, 'schedules follow their agent');

    await act({ action: 'memory', text: 'Note' });
    assert.ok(existsSync(join(process.env.LOCAL_AI_TEAM_DATA_DIR, project + '.md')));
    await act({ action: 'projectRemove', confirm: 'Mauvais nom' }, 400);
    await act({ action: 'projectRemove', confirm: 'Gestion' });
    current = await state();
    assert.equal(current.projects.some(item => item.id === project), false);
    assert.equal(existsSync(join(process.env.LOCAL_AI_TEAM_DATA_DIR, project + '.md')), false);

    assert.deepEqual(current.projects, []);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
