import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openStateStore } from '../../dist/packages/database/storage.js';
import { supervise } from '../../dist/apps/worker/supervisor.js';

const HOUR = 3_600_000;
test('the home page recaps an absence, survives a reload and follows changes without duplicates', { timeout: 90_000 }, async t => {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const dir = await mkdtemp(join(tmpdir(), 'lat-home-'));
  const store = openStateStore(dir);
  const state = store.load();
  const ago = hours => new Date(Date.now() - hours * HOUR).toISOString();
  state.projects.push({ id: 'alpha', name: 'Alpha', modules: ['dev'] }, { id: 'beta', name: 'Bêta', modules: ['dev'] });
  for (const [id, project, hours] of [['a', 'alpha', 3], ['b', 'beta', 5], ['old', 'alpha', 40]]) {
    state.tasks.push({ id, project, kind: 'code', title: 'Mission ' + id, date: ago(50), status: 'failed', error: 'Docker est arrêté.',
      repos: [], events: [{ label: 'Échec', date: ago(hours) }] });
  }
  store.save(state);
  store.close();
  const service = supervise({ ...process.env, PORT: String(port), LOCAL_AI_TEAM_MODE: 'local', LOCAL_AI_TEAM_DATA_DIR: dir, LOCAL_AI_TEAM_NOTIFY: 'off' });
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    service.stop(0);
    await delay(1500);
    await rm(dir, { recursive: true, force: true });
  });
  const address = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100 && !await fetch(address + '/api/state').then(response => response.ok, () => false); i++) await delay(200);

  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(address + '/#overview/alpha');
    await page.getByRole('heading', { name: 'À décider', exact: true }).waitFor();
    assert.equal(await page.getByText('dernière visite').count(), 0, 'no recap on the first visit');

    await page.evaluate(seen => localStorage.setItem('lat-visit', JSON.stringify({ since: null, seen })), Date.now() - 14 * HOUR);
    await page.reload();
    const blocked = page.locator('.recap-blocked');
    await blocked.locator('summary').click();
    assert.equal(await blocked.locator('a').count(), 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    await page.reload();
    await blocked.locator('summary').click();
    assert.equal(await blocked.locator('a').count(), 2, 'a reload keeps the recap');

    if (width === 390) {
      // A decision taken elsewhere updates the list in place, still unfolded.
      const answer = await page.evaluate(async () => (await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancelDecision', kind: 'mission', project: 'beta', id: 'b' }) })).status);
      assert.equal(answer, 200);
      await page.waitForFunction(() => document.querySelectorAll('.recap-blocked a').length === 1);
      assert.equal(await blocked.locator('a').isVisible(), true);
    }
    await blocked.locator('a', { hasText: 'Mission a' }).click();
    await page.getByRole('heading', { name: 'Mission a' }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  }
});
