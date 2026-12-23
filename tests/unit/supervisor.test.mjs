import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { live } from '../support/live.mjs';

test('API and worker restart independently without losing a committed project', async t => {
  const { origin, service, get, ready } = await live(t);
  const response = await fetch(origin + '/api/action', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'project', name: 'Supervision' }),
  });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  for (const role of ['api', 'worker']) {
    const other = role === 'api' ? 'worker' : 'api';
    const sibling = service[other];
    const previous = service[role];
    previous.kill('SIGKILL');
    await once(previous, 'exit');
    await ready();
    assert.equal(service[other], sibling);
    assert.notEqual(service[role], previous);
    const { projects } = await (await get('/api/v1/workspace?page=work&project=' + id)).json();
    assert.equal(projects.find(project => project.id === id).name, 'Supervision');
  }
});

test('the supervised API protects worker data and ends a browser session on logout', async t => {
  const password = 'test-password-for-http';
  const { origin, get } = await live(t, { LOCAL_AI_TEAM_MODE: 'server', LOCAL_AI_TEAM_HOST: '127.0.0.1',
    LOCAL_AI_TEAM_PASSWORD: password, LOCAL_AI_TEAM_TOKEN: '' });
  assert.equal((await get('/api/v1/workspace')).status, 401);
  const post = (path, body, cookie = '') => fetch(origin + path, { method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const session = await post('/api/login', { password });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const state = await fetch(origin + '/api/v1/workspace', { headers: { cookie } });
  assert.equal(state.status, 200);
  assert.equal((await state.json()).serverMode, true);
  assert.equal((await post('/api/logout', {}, cookie)).status, 200);
  assert.equal((await fetch(origin + '/api/worker', { headers: { cookie } })).status, 401);
});
