import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

test('scheduled PM caps the backlog, uses the previous commit and keeps security findings local', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-scheduled-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.LOCAL_AI_TEAM_DATA_DIR = join(dir, 'data');
  const repo = join(dir, 'repo');
  await mkdir(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  await writeFile(join(repo, 'package-lock.json'), '{}\n');
  await writeFile(join(repo, 'service.js'), 'export const revision = 1;\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Snapshot initial');
  const base = git('rev-parse', 'HEAD');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { prompt, format } = JSON.parse(options.body);
    if (prompt.startsWith('Sélectionne les fichiers')) {
      const [listing] = JSON.parse(prompt.split('\n\n').at(-1)).repositories;
      return Response.json({ response: JSON.stringify({ files: [{ repo: listing.repo, path: 'service.js' }] }) });
    }
    calls.push(JSON.parse(prompt.split('\n\n').at(-1)));
    // Analyses ask Ollama for the structured shape; the security audit stays in Markdown.
    if (!format) return Response.json({ response: '## Constats\nAucune alerte confirmée.' });
    assert.deepEqual(format.required, ['summary', 'proposals', 'lessons']);
    return Response.json({ response: JSON.stringify({ summary: 'Synthèse.', lessons: [], proposals: [
      { title: 'Première', repo: 'fixture', body: 'Un constat.' }, { title: 'Deuxième', repo: '', body: 'Un constat.' }] }) });
  });
  const { server } = await import('../server.mjs');
  const request = (url, payload) => new Promise(done => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), { method: payload ? 'POST' : 'GET', url,
      headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' } });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, JSON.parse(body)]); } });
  });
  const { id: project } = (await request('/api/action', { action: 'project', name: 'Fixture' }))[1];
  const act = async (fields, expected = 200) => {
    const [status, body] = await request('/api/action', { project, ...fields });
    assert.equal(status, expected, JSON.stringify(body));
    return body;
  };
  const state = async () => (await request('/api/state'))[1];
  async function ended(id) {
    for (let index = 0; index < 100; index++) {
      const value = await state();
      const run = value.runs.find(item => item.id === id);
      if (run?.status === 'failed') assert.fail(run.error);
      if (run?.status === 'done') return value;
      await delay(20);
    }
    assert.fail('Le passage ne se termine pas');
  }
  await act({ action: 'repo', name: 'fixture', path: repo });
  await act({ action: 'agent', name: 'PM', role: 'Product Manager', cli: 'ollama', model: 'fixture' });
  const agent = (await state()).agents[0].id;
  await act({ action: 'schedule', agent, title: 'PM quotidien', day: 'daily', time: '09:00', proposalLimit: 1, pendingLimit: 1 });
  const schedule = (await state()).schedules[0].id;
  const run = async () => (await act({ action: 'scheduleNow', id: schedule })).id;
  const initial = await ended(await run());
  const first = initial.inbox[0];
  assert.match(first.text, /Première/);
  assert.doesNotMatch(first.text, /Deuxième/);
  const skipped = await run();
  assert.match((await ended(skipped)).runs.find(item => item.id === skipped).skipped, /Plafond/);
  assert.equal(calls.length, 1);

  await act({ action: 'decision', id: first.id, status: 'dismissed', reason: 'Doublon avec le chantier existant' });
  await writeFile(join(repo, 'service.js'), 'export const revision = 2;\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Mise à jour du service');
  await ended(await run());
  assert.equal(calls[1].repositories[0].previous, base);
  assert.deepEqual(calls[1].repositories[0].changed, ['service.js']);
  assert.match(calls[1].repositories[0].commits, /Mise à jour du service/);
  // A delta pass can still read the files the agent asks for.
  assert.deepEqual(calls[1].repositories[0].selectedFiles, [{ path: 'service.js', content: 'export const revision = 2;\n' }]);
  assert.equal(calls[1].previousDecisions[0].reason, 'Doublon avec le chantier existant');

  await act({ action: 'agent', name: 'Audit', role: 'Sécurité', cli: 'ollama', model: 'fixture', createIssues: 'on' });
  const security = (await state()).agents.find(item => item.security);
  assert.equal(security.createIssues, false);
  const routine = { action: 'schedule', title: 'Sécurité hebdomadaire', day: '1', time: '08:00', agent: security.id, updateDeveloper: agent };
  await act({ ...routine, updateDeveloper: security.id }, 400);
  await act({ ...routine, agent, updateDeveloper: security.id }, 400);
  await act(routine);
  assert.equal((await state()).schedules.find(s => s.agent === security.id).updateDeveloper, agent);
  const cloud = { action: 'agent', name: 'Audit externe', role: 'Sécurité', cli: 'claude' };
  await act(cloud, 400);
  await act({ ...cloud, securityMode: 'external' });
  await act({ action: 'agent', name: 'Dev', role: 'Dev', cli: 'codex' });
  await act({ action: 'agent', name: 'TL', role: 'Tech Lead', cli: 'copilot' });
  const team = (await state()).agents;
  const mixed = { ...routine, updateDeveloper: team.find(a => a.cli === 'codex').id,
    updateReviewer: team.find(a => a.cli === 'copilot').id, updateDevModel: 'dev-model', updateReviewModel: 'review-model' };
  await act(mixed, 400);
  const external = team.find(a => a.cli === 'claude');
  await act({ ...mixed, agent: external.id, updateReviewer: mixed.updateDeveloper }, 400);
  await act({ ...mixed, agent: external.id });
  const saved = (await state()).schedules.find(s => s.agent === external.id);
  assert.equal(saved.externalSecurity, true);
  assert.equal(saved.updateReviewer, mixed.updateReviewer);
  assert.equal(saved.updateDevModel, mixed.updateDevModel);
  assert.equal(saved.updateReviewModel, mixed.updateReviewModel);
  const audit = async () => (await act({ action: 'run', title: 'Audit', agent: security.id })).id;
  await ended(await audit());
  const auditBase = git('rev-parse', 'HEAD');
  await writeFile(join(repo, 'service.js'), 'export const revision = 3;\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Delta sécurité');
  const result = await ended(await audit());
  const report = result.inbox.find(item => item.confidential);
  assert.ok(report);
  assert.equal(report.externalSecurity, false);
  assert.deepEqual(report.issueDrafts, []);
  assert.deepEqual(report.recoverableProposals, []);
  const auditEvidence = calls.at(-1).repositories[0];
  assert.equal(auditEvidence.previous, auditBase);
  assert.deepEqual(auditEvidence.lockfiles, ['package-lock.json']);
  assert.match(auditEvidence.evidence[0].diff, /revision = 3/);
  await act({ action: 'decision', id: report.id, status: 'accepted' });
  await act({ action: 'publishIssue', id: report.id, title: 'Ne pas publier', approved: 'on' }, 400);
  await act({ action: 'recoverDraft', id: report.id, number: '1' }, 400);
});
