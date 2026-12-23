import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openStateStore } from '../../dist/packages/database/storage.js';

test('npm run dev serves the interface, the API and the events on one address, then stops cleanly', { timeout: 120_000 }, async t => {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const dir = await mkdtemp(join(tmpdir(), 'lat-dev-'));
  const store = openStateStore(dir);
  const state = store.load();
  state.projects.push({ id: 'alpha', name: 'alpha', modules: ['dev'] });
  state.tasks.push({ id: 't-alpha', project: 'alpha', kind: 'code', title: 'Mission alpha',
    date: new Date().toISOString(), status: 'failed', error: 'Test en échec', repos: [], events: [] });
  store.save(state);
  store.close();

  const env = { ...process.env, PORT: String(port), LOCAL_AI_TEAM_MODE: 'local', LOCAL_AI_TEAM_DATA_DIR: dir };
  delete env.LOCAL_AI_TEAM_HOST;
  const dev = spawn(process.execPath, ['scripts/dev.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [dev.stdout, dev.stderr]) stream.on('data', data => { output += data; });
  const exit = once(dev, 'exit');
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    dev.kill('SIGTERM');
    await exit;
    await rm(dir, { recursive: true, force: true });
  });
  const until = async (check, message) => {
    for (const end = Date.now() + 60_000; Date.now() < end; await delay(200)) if (await check()) return;
    assert.fail(message + '\n' + output);
  };
  await until(() => /\[worker\] En ligne/.test(output), 'Service absent.');

  const origin = 'http://127.0.0.1:' + port;
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/missions?project=alpha');
  await page.getByText('Mission alpha', { exact: true }).first().waitFor();
  await page.goto(origin + '/#work/alpha');
  await page.getByText('Suivi en direct').waitFor();
  assert.deepEqual(errors, []);

  const post = from => fetch(origin + '/api/action', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: from }, body: '{}' });
  assert.equal((await post(origin)).status, 400);
  assert.equal((await post('http://evil.test')).status, 403);

  const events = await fetch(origin + '/api/events');
  const { value } = await events.body.getReader().read();
  assert.match(new TextDecoder().decode(value), /event: change/);

  dev.kill('SIGINT');
  assert.deepEqual(await exit, [0, null]);
  await assert.rejects(fetch(origin + '/api/worker'));
  assert.match(output, /\[api\] Local AI Team/);
});
