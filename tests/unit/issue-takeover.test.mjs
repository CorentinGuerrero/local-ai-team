import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { createObjectives } from '../../dist/packages/development/objectives.js';

// Fake `gh`: records each call; the label request fails while FAKE_LABEL_FAIL exists.
const gh = `#!/usr/bin/env node
import fs from 'node:fs/promises';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const endpoint = process.argv.at(-1);
await fs.appendFile(process.env.FAKE_LOG, JSON.stringify({ endpoint, input }) + '\\n');
if (endpoint === 'user') console.log('{"login":"fixture"}');
else if (endpoint.startsWith('repos/acme/web/issues?')) console.log('[[]]');
else if (endpoint === 'repos/acme/web/issues') console.log('{"html_url":"https://github.com/acme/web/issues/7"}');
else if (endpoint === 'repos/acme/web/labels/ready') console.log('{"name":"ready"}');
else if (endpoint === 'repos/acme/web/issues/7/labels') {
  if (await fs.stat(process.env.FAKE_LABEL_FAIL).catch(() => null)) { console.error('Label refusé.'); process.exitCode = 1; }
  else console.log('[]');
} else process.exitCode = 1;
`;

async function fixture(autonomy) {
  const dir = await mkdtemp(join(tmpdir(), 'takeover-'));
  const bin = join(dir, 'bin');
  const repoPath = join(dir, 'web');
  await mkdir(bin);
  await mkdir(repoPath);
  await writeFile(join(bin, 'gh'), gh, { mode: 0o700 });
  execFileSync('git', ['init', '--quiet', repoPath]);
  execFileSync('git', ['-C', repoPath, 'remote', 'add', 'origin', 'https://github.com/acme/web.git']);
  const log = join(dir, 'gh.log');
  const failFlag = join(dir, 'label-fails');
  await writeFile(log, '');
  Object.assign(process.env, { FAKE_LOG: log, FAKE_LABEL_FAIL: failFlag, PATH: bin + delimiter + process.env.PATH });
  const project = { id: 'proj', autonomy };
  const proposal = { id: 'p1', project: 'proj', title: 'Piste', status: 'accepted' };
  const state = { repos: [{ id: 'web', project: 'proj', name: 'web', path: repoPath }], inbox: [proposal] };
  const { sendIssue } = createObjectives({
    getState: () => state, commit: change => change(state), now: () => '2026-12-16T10:00:00.000Z',
    belongs: (list, id, projectId) => list.find(item => item.id === id && item.project === projectId),
    required: value => String(value ?? '').trim(),
    journalEntry() {},
  });
  const send = (input = {}) => sendIssue(project, proposal, { approved: 'on', repo: 'web', title: 'Titre', text: 'Description détaillée.', takeover: 'on', ...input });
  const calls = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const creations = async () => (await calls()).filter(call => call.endpoint === 'repos/acme/web/issues' && call.input);
  const labelings = async () => (await calls()).filter(call => call.endpoint === 'repos/acme/web/issues/7/labels');
  return { dir, proposal, project, send, creations, labelings, failFlag };
}

const automatic = { mode: 'draft', label: 'ready', repos: ['web'] };

test('a published issue receives the takeover label when the box is checked', async () => {
  const { dir, proposal, send, labelings } = await fixture(automatic);
  try {
    await send();
    assert.deepEqual((await labelings()).map(call => JSON.parse(call.input)), [{ labels: ['ready'] }]);
    assert.equal(proposal.issue.state, 'done');
    assert.equal(proposal.issue.url, 'https://github.com/acme/web/issues/7');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('no label request is sent when the box is unchecked or the project is manual', async () => {
  for (const [autonomy, input] of [[automatic, { takeover: undefined }], [{ ...automatic, mode: 'manual' }, {}], [{ ...automatic, paused: true }, {}], [undefined, {}]]) {
    const { dir, proposal, send, labelings } = await fixture(autonomy);
    try {
      await send(input);
      assert.equal((await labelings()).length, 0);
      assert.equal(proposal.issue.state, 'done');
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
});

test('resuming after the project switched to manual mode does not apply the stored label', async () => {
  for (const change of [{ mode: 'manual' }, { paused: true }, { repos: [] }, { label: 'autre' }]) {
    const { dir, proposal, project, send, creations, labelings, failFlag } = await fixture({ ...automatic });
    try {
      await writeFile(failFlag, '');
      await assert.rejects(send(), /n’a pas pu être appliqué/);
      const attempts = (await labelings()).length;
      await rm(failFlag);
      Object.assign(project.autonomy, change);
      await send();
      assert.equal((await labelings()).length, attempts);
      assert.equal((await creations()).length, 1);
      assert.equal(proposal.issue.state, 'done');
      assert.match(proposal.issue.skipped, /Label « ready » non appliqué/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
});

test('a label failure keeps the issue URL and resuming only redoes the label', async () => {
  const { dir, proposal, send, creations, labelings, failFlag } = await fixture(automatic);
  try {
    await writeFile(failFlag, '');
    await assert.rejects(send(), /Issue créée \(https:\/\/github\.com\/acme\/web\/issues\/7\) mais le label « ready » n’a pas pu être appliqué/);
    assert.equal(proposal.issue.state, 'labelFailed');
    assert.equal(proposal.issue.url, 'https://github.com/acme/web/issues/7');
    await rm(failFlag);
    await send({ takeover: undefined });
    assert.equal((await creations()).length, 1);
    assert.equal((await labelings()).length, 2);
    assert.equal(proposal.issue.state, 'done');
    assert.equal(proposal.issue.url, 'https://github.com/acme/web/issues/7');
    await assert.rejects(send(), /déjà été publiée/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
