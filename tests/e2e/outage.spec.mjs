import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { live } from '../support/live.mjs';

test('the interface survives a worker that cannot start, explains why and starts it again', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  let dir;
  const { origin, service, get } = await live(t, {}, path => { dir = path; });
  const post = (path, body) => fetch(origin + path, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post('/api/action', { action: 'project', name: 'Panne' })).status, 200);
  assert.equal((await post('/api/worker/restart', {})).status, 409, 'a working worker is never interrupted');

  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.locator('#project-switch').waitFor();
  const warning = page.locator('#worker-warning');
  assert.equal(await warning.isVisible(), false);

  // Another live process takes the data over as soon as the worker dies: every new start is refused.
  const { api, worker } = service;
  worker.kill('SIGKILL');
  await once(worker, 'exit');
  const db = new DatabaseSync(join(dir, 'local-ai-team.sqlite'));
  t.after(() => db.close());
  db.prepare('INSERT OR REPLACE INTO worker_owner VALUES (1,?,?,?)').run('autre', process.pid, Date.now() + 600_000);

  await warning.getByText('Une autre copie de Local AI Team utilise les mêmes données.').waitFor();
  assert.equal(service.api, api);
  assert.equal(process.exitCode, undefined);
  const { online, outage } = await (await get('/api/worker')).json();
  assert.equal(online, false);
  assert.ok(outage.attempts > 1);
  // A page opened during the outage explains it too.
  const late = await browser.newPage({ viewport: { width: 390, height: 850 } });
  await late.goto(origin);
  await late.locator('#worker-warning').getByText('Ferme l’autre copie.').waitFor();
  assert.equal(await late.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.CAPTURES) {
    await page.screenshot({ path: join(process.env.CAPTURES, 'panne.png') });
    await late.screenshot({ path: join(process.env.CAPTURES, 'panne-mobile.png') });
  }

  // The wait between two tries has grown enough for the button to matter.
  while ((await (await get('/api/worker')).json()).outage.attempts < 5) await page.waitForTimeout(200);
  db.exec('DELETE FROM worker_owner');
  await page.getByRole('button', { name: 'Relancer maintenant' }).click();
  await warning.waitFor({ state: 'hidden' });
  await late.locator('#topbar').getByText('Panne', { exact: true }).waitFor();
  await late.locator('#worker-warning').waitFor({ state: 'hidden' });
  assert.equal((await (await get('/api/worker')).json()).outage, undefined);
  assert.equal((await post('/api/action', { action: 'project', name: 'Reprise' })).status, 200);
  assert.deepEqual(errors, []);
});
