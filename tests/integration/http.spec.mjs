import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStateStore } from '../../dist/packages/database/storage.js';
const { createApi } = await import(new URL('../../dist/apps/api/src/main.js', import.meta.url).href);

test('Nest serves the application, session and protected routes with one shared runtime', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lat-nest-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const password = 'local-test-password';
  Object.assign(process.env, {
    LOCAL_AI_TEAM_DATA_DIR: dir, LOCAL_AI_TEAM_MODE: 'server',
    LOCAL_AI_TEAM_PASSWORD: password, LOCAL_AI_TEAM_TOKEN: 'a'.repeat(40),
  });
  const id = 'a'.repeat(36);
  const store = openStateStore(dir);
  const seed = store.load();
  seed.projects.push({ id: 'media', name: 'Media', modules: ['communication'], videos: [{ id, status: 'ready' }] });
  store.save(seed);
  store.close();
  await mkdir(join(dir, 'videos', id), { recursive: true });
  await writeFile(join(dir, 'videos', id, 'movie.mp4'), Buffer.from([0, 1, 2, 255, 4]));
  const { app } = await import('../support/api.mjs');
  t.after(() => app.close());
  const host = 'team.example.test';
  const json = { host, origin: 'https://' + host, 'content-type': 'application/json' };
  const post = (url, payload, headers = json) => app.inject({ method: 'POST', url, headers, payload });
  const get = (url, headers = {}) => app.inject({ method: 'GET', url, headers: { host, ...headers } });

  for (const url of ['/api/worker', '/api/v1/workspace', '/api/projects', '/api/memory', '/api/task', '/api/v1/missions', '/api/events']) {
    assert.equal((await get(url)).statusCode, 401, url);
  }
  assert.equal((await get('/api/session', { authorization: 'Bearer ' + 'a'.repeat(40) })).json().authenticated, false);
  assert.equal((await post('/api/login', { password }, { ...json, origin: 'https://other.example.test' })).statusCode, 403);
  const login = await post('/api/login', { password });
  assert.equal(login.statusCode, 200);
  const cookie = String(login.headers['set-cookie']).split(';')[0];
  const video = '/api/video?project=media&id=' + id + '&format=mp4';
  const partial = await get(video, { cookie, range: 'bytes=2-3' });
  assert.equal(partial.statusCode, 206);
  assert.equal(partial.headers['content-range'], 'bytes 2-3/5');
  assert.deepEqual(partial.rawPayload, Buffer.from([2, 255]));
  assert.equal((await get(video, { cookie, range: 'bytes=5-' })).statusCode, 416);
  const created = await post('/api/action', { action: 'project', name: 'Projet partagé' }, { ...json, cookie });
  assert.equal(created.statusCode, 200);
  const project = created.json().id;
  assert.ok(project);
  const scoped = await get('/api/v1/workspace?page=work&project=' + project, { cookie });
  assert.equal(scoped.json().scopedProject, project);
  assert.equal(scoped.json().projects.find(p => p.id === 'media').videos, undefined);
  assert.equal((await get('/api/v1/workspace?project=absent', { cookie })).statusCode, 404);
  assert.equal((await post('/api/action', { action: 123 }, { ...json, cookie })).statusCode, 400);
  const board = '/api/v1/missions?project=' + project;
  assert.deepEqual((await get(board, { cookie })).json(), { project: { id: project, name: 'Projet partagé' }, missions: [] });
  /** @type {Array<[string, number]>} */
  const endpoints = [
    ['/api/session', 200], ['/api/worker', 200], ['/api/v1/workspace', 200], ['/api/projects', 200], [board, 200], ['/api/v1/missions', 400],
    ['/api/memory?project=' + project, 200], ['/api/task?project=' + project + '&id=missing', 404],
    ['/api/patch', 404], ['/api/video', 404], ['/api/state', 200], ['/api/memory/context?project=' + project, 200],
  ];
  for (const [url, status] of endpoints) {
    const response = await get(url, { cookie });
    assert.equal(response.statusCode, status, url);
    if (status >= 400) assert.equal(typeof response.json().error, 'string', url);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
  }
  const download = await get('/api/memory/export?project=' + project, { cookie });
  assert.match(download.headers['content-type'], /^text\/markdown/);
  assert.match(download.headers['content-disposition'], /memoire.md/);
  assert.equal((await post('/api/login', { password: 'a'.repeat(4096) })).statusCode, 413);
  const tooLarge = await post('/api/action', { action: 'memory', project, notes: 'é'.repeat(32768) }, { ...json, cookie });
  assert.equal(tooLarge.statusCode, 413);
  assert.equal(tooLarge.json().error, 'Contenu trop long.');
  assert.equal((await post('/api/action', '{', { ...json, cookie })).statusCode, 400);
  assert.equal((await post('/api/action', { action: 'project' }, { ...json, cookie, origin: 'https://other.example.test' })).statusCode, 403);
  assert.equal((await get('/server.mjs')).statusCode, 404);
  assert.equal((await get('/app.js')).statusCode, 404);
  assert.match((await get('/assets/main.js')).headers['content-type'], /^text\/javascript/);
  assert.match((await get('/')).headers['content-security-policy'], /frame-ancestors 'self'/);
  assert.equal((await post('/api/logout', {}, { ...json, cookie })).statusCode, 200);
  assert.equal((await get(board, { cookie })).statusCode, 401);
  assert.equal((await get('/')).statusCode, 200);
  for (let i = 0; i < 5; i++) {
    assert.equal((await get(board, { authorization: 'Bearer wrong' })).statusCode, 401);
  }
  const limited = await get(board, { authorization: 'Bearer wrong' });
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
});

test('local host policy applies before dispatch to a Nest controller', async t => {
  const app = await createApi({
    acceptsHost: () => false, responseHeaders: () => ({}), streams: { close() {} },
  });
  t.after(() => app.close());
  assert.equal((await app.inject({ method: 'GET', url: '/api/session' })).statusCode, 403);
});
