import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { runPrompt } from '../../dist/packages/agents/runner.js';
import { QuotaError, quotaBlock, quotaFailure, quotaResume, startUsage, withUsage } from '../../dist/packages/core/usage.js';

test('quota messages give a resume time with a margin, and other failures are left alone', () => {
  const clock = new Date(2026, 10, 28, 10, 0);
  const local = (day, hours, minutes) => new Date(2026, 10, day, hours, minutes).toISOString();
  assert.equal(quotaResume('Claude AI usage limit reached|1796000000', clock), new Date(1796000000 * 1000 + 60_000).toISOString());
  assert.equal(quotaResume('Try again in 2 hours 13 minutes.', clock), local(28, 12, 14));
  assert.equal(quotaResume('5-hour limit reached ∙ resets 3pm', clock), local(28, 15, 1));
  assert.equal(quotaResume('Rate limit reached, try again at 9:30 AM', clock), local(29, 9, 31));
  assert.equal(quotaResume('429 Too Many Requests', clock), local(28, 10, 30));
  assert.equal(quotaResume('limit reached|9999999999', clock), new Date(clock.getTime() + 7 * 86_400_000).toISOString());
  assert.equal(quotaFailure('claude', 'Error: ENOENT'), null);
  assert.equal(quotaFailure('ollama', 'rate limit'), null);
  assert.equal(quotaFailure('claude', 'La revue mentionne un rate limit mal géré.', { exitedCleanly: true }), null);
  assert.ok(quotaFailure('claude', 'Claude AI usage limit reached|1796000000', { exitedCleanly: true }) instanceof QuotaError);
});

test('a CLI quota pauses the engine for the whole project queue without spawning it again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'quota-'));
  const originalPath = process.env.PATH;
  try {
    const calls = join(dir, 'calls');
    await writeFile(join(dir, 'claude'), `#!/bin/sh\necho call >> '${calls}'\necho "You've hit your usage limit · resets 3pm" >&2\nexit 1\n`);
    await chmod(join(dir, 'claude'), 0o700);
    process.env.PATH = dir + delimiter + originalPath;
    let state = { projects: [{ id: 'a' }], usage: [] };
    const context = { getState: () => state, commit(update) { const next = structuredClone(state); update(next); state = next; },
      project: 'a', id: 'mission', now: () => new Date().toISOString() };
    const agent = { id: 'dev', cli: 'claude' };
    const error = await withUsage(context, () => runPrompt(agent, 'brief')).catch(error => error);
    assert.ok(error instanceof QuotaError, error.message);
    assert.equal(error.quota.engine, 'claude');
    assert.ok(quotaBlock(state, 'claude'));
    assert.equal(quotaBlock(state, 'codex'), null);
    assert.throws(() => withUsage({ ...context, id: 'other' }, () => startUsage(agent, 'brief')), QuotaError);
    assert.equal(quotaBlock(state, 'claude', Date.parse(state.engineQuota.claude.until) + 1), null);
    assert.equal((await readFile(calls, 'utf8')).trim().split('\n').length, 1);
  } finally {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});

test('reset hours follow the announced time zone, including around a DST change', () => {
  const clock = new Date('2026-11-28T10:00:00Z');
  assert.equal(quotaResume('limit reached · resets 3pm (America/New_York)', clock), '2026-11-28T20:01:00.000Z');
  assert.equal(quotaResume('Your limit will reset at 9am (Asia/Tokyo)', clock), '2026-11-29T00:01:00.000Z');
  assert.equal(quotaResume('resets 2am (Europe/Paris)', new Date('2026-03-28T12:00:00Z')), '2026-03-29T01:01:00.000Z');
});

// Formats taken from the installed CLIs: Claude Code 2.1.332 and the Codex standalone binary.
test('reset times are read from the real Claude Code and Codex messages', () => {
  const clock = new Date('2026-11-28T10:00:00Z');
  assert.equal(quotaResume("You've hit your weekly limit · resets Dec 3, 3pm (Europe/Paris)", clock), '2026-12-03T14:01:00.000Z');
  assert.equal(quotaResume("You've hit your Opus limit. It resets Dec 1, 2026, 9:30am (America/New_York).", clock), '2026-12-01T14:31:00.000Z');
  assert.equal(quotaResume('spend limit reached · resets Aug 8', clock), new Date(clock.getTime() + 7 * 86_400_000).toISOString());
  const codex = new Date(2026, 10, 28, 15, 43).toISOString();
  assert.equal(quotaResume("You've hit your usage limit. Upgrade to Plus to continue using Codex, or try again at Nov 28th, 2026 3:42 PM.", clock), codex);
  assert.equal(quotaResume("You've hit your usage limit. Try again later.", clock), '2026-11-28T10:30:00.000Z');
  assert.ok(quotaFailure('claude', "You've hit your session limit · resets 3pm (Europe/Paris)", { exitedCleanly: true }));
  assert.ok(quotaFailure('codex', "You've hit your usage limit for GPT-6 Sol. Switch to another model now, or try again at Nov 28th, 2026 3:42 PM."));
});

test('agentic development paused by a quota resumes at the same step with its edits', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdir } = await import('node:fs/promises');
  const { develop } = await import('../../dist/packages/development/development.js');
  const dir = await mkdtemp(join(tmpdir(), 'quota-resume-'));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  const originalPath = process.env.PATH;
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  try {
    await mkdir(repo);
    await mkdir(bin);
    git('init', '-q', '-b', 'main');
    await writeFile(join(repo, 'README.md'), 'Initial\n');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Base');
    const responses = [
      { tool: 'read', repo: 'repo', path: 'README.md' },
      { tool: 'edit', repo: 'repo', path: 'README.md', before: 'Initial', after: 'Modifié' },
      'QUOTA',
      { tool: 'finish', summary: 'Terminé après la reprise' },
    ];
    for (const [index, response] of responses.entries()) {
      await writeFile(join(dir, 'response-' + index), response === 'QUOTA' ? '' : JSON.stringify(response));
    }
    const prompts = join(dir, 'prompts');
    await mkdir(prompts);
    await writeFile(join(bin, 'claude'), `#!/bin/sh
count=$(ls '${prompts}' | wc -l | tr -d ' ')
cat > '${prompts}/'$count
if [ ! -s '${dir}/response-'$count ]; then
  echo "You've hit your session limit · resets 3pm (Europe/Paris)" >&2
  exit 1
fi
cat '${dir}/response-'$count
`);
    await chmod(join(bin, 'claude'), 0o700);
    process.env.PATH = bin + delimiter + originalPath;
    const repos = [{ path: repo, id: 'repo', name: 'Fixture' }];
    const developer = { cli: 'claude', agenticDevelopment: true };
    const paused = await develop({ title: 'Modifier' }, repos, developer).catch(error => error);
    assert.ok(paused instanceof QuotaError, paused.message);
    assert.equal(paused.progress.turn, 2);
    assert.deepEqual(paused.progress.changes.map(({ path, content }) => [path, content]), [['README.md', 'Modifié\n']]);
    await writeFile(join(dir, 'response-2'), JSON.stringify(responses[3]));
    const resumed = await develop({ title: 'Modifier', developmentProgress: paused.progress }, repos, developer);
    assert.deepEqual(resumed.changes, [{ repo: 'repo', path: 'README.md', content: 'Modifié\n' }]);
    assert.equal(resumed.summary, 'Terminé après la reprise');
    const { readdir } = await import('node:fs/promises');
    assert.equal((await readdir(prompts)).length, 4, 'la reprise ne rejoue ni la lecture ni l’édition');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'Amont');
    await writeFile(join(dir, 'response-4'), JSON.stringify({ tool: 'finish', summary: 'Rien' }));
    await assert.rejects(develop({ title: 'Modifier', developmentProgress: paused.progress }, repos, developer), /sans modification/);
  } finally {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});
