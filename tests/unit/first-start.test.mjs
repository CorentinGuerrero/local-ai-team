import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { missingEngine } from '../../dist/packages/agents/runner.js';

test('a port already in use stops the service with a way out instead of a stack trace', { timeout: 30_000 }, async () => {
  const busy = createServer().listen(0, '127.0.0.1');
  await once(busy, 'listening');
  const { port } = busy.address();
  const dir = await mkdtemp(join(tmpdir(), 'lat-port-'));
  try {
    const env = { ...process.env, PORT: String(port), LOCAL_AI_TEAM_MODE: 'local', LOCAL_AI_TEAM_DATA_DIR: dir };
    for (const name of ['LOCAL_AI_TEAM_HOST', 'LOCAL_AI_TEAM_LISTEN_PORT']) delete env[name];
    const service = spawn(process.execPath, ['dist/apps/worker/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [service.stdout, service.stderr]) stream.setEncoding('utf8').on('data', part => { output += part; });
    const [code] = await once(service, 'close');
    assert.equal(code, 1);
    assert.match(output, new RegExp('le port ' + port + ' est déjà utilisé'));
    assert.match(output, new RegExp('PORT=' + (port + 1) + ' npm start'));
    assert.doesNotMatch(output, /\n\s+at /);
  } finally {
    busy.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a missing engine is named, with the commands that install and connect it', () => {
  assert.match(missingEngine('codex'), /^Codex est introuvable[\s\S]*npm install -g @openai\/codex[\s\S]*codex login/);
  assert.match(missingEngine('claude'), /^Claude Code est introuvable/);
  assert.match(missingEngine('copilot'), /@github\/copilot/);
});
