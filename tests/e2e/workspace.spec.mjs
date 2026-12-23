import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { live } from '../support/live.mjs';
import { openStateStore } from '../../dist/packages/database/storage.js';

test('authenticated workspace, mission filters, direct links and logout on desktop and mobile', async t => {
  const password = 'only-for-test-12345';
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const { origin } = await live(t, { LOCAL_AI_TEAM_MODE: 'server', LOCAL_AI_TEAM_HOST: '127.0.0.1',
    HOST: '127.0.0.1', LOCAL_AI_TEAM_PASSWORD: password }, dir => {
    const store = openStateStore(dir);
    const state = store.load();
    for (const id of ['alpha', 'beta']) {
      state.projects.push({ id, name: id, modules: ['dev'] });
      state.tasks.push({ id: 't-' + id, project: id, kind: 'code', title: 'Mission ' + id,
        date: new Date().toISOString(), status: 'failed', error: 'Test en échec', repos: [],
        events: [{ label: 'Mise en file', date: new Date().toISOString() }, { label: 'Échec', date: new Date().toISOString() }] });
    }
    store.save(state);
    store.close();
  });
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/#work/alpha');
    await page.locator('#login-password').fill(password);
    await page.locator('#login-form button').click();
    await page.getByText('Suivi en direct').click();
    const mission = page.getByText('Mission alpha', { exact: true });
    await mission.waitFor();
    assert.equal(await page.getByText('Mission beta').count(), 0);
    await page.getByRole('searchbox').fill('absent');
    await page.getByText('Tout afficher').click();
    await mission.click();
    await page.waitForURL('**/#mission/alpha/t-alpha');
    await page.reload();
    await page.locator('#app').getByText('Mission alpha', { exact: true }).first().waitFor();
    if (width === 390) await page.locator('.mobile-menu').click();
    await page.locator('#project-switch').selectOption('beta');
    await page.locator('#topbar').getByText('beta', { exact: true }).waitFor();
    if (width === 390) await page.locator('.mobile-menu').click();
    await page.getByText('Déconnexion').click();
    await page.locator('#login-password').waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
});
