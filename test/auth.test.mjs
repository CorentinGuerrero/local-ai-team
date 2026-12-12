import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAuth } from '../core/auth.mjs';

const password = 'mot-de-passe-de-test';
const token = 'jeton-de-test-0123456789-0123456789';
const serverEnv = () => ({ LOCAL_AI_TEAM_MODE: 'server', LOCAL_AI_TEAM_PASSWORD: password });

test('the configuration keeps the local mode closed and requires a password in server mode', () => {
  const local = createAuth({});
  assert.deepEqual([local.serverMode, local.host], [false, '127.0.0.1']);
  assert.equal(local.check({ headers: {} }).ok, true);
  assert.throws(() => createAuth({ LOCAL_AI_TEAM_HOST: '0.0.0.0' }), /sans authentification/);
  assert.throws(() => createAuth({ LOCAL_AI_TEAM_MODE: 'Server' }), /LOCAL_AI_TEAM_MODE/);
  assert.throws(() => createAuth({ LOCAL_AI_TEAM_MODE: 'server' }), /12 caractères/);
  assert.throws(() => createAuth({ LOCAL_AI_TEAM_MODE: 'server', LOCAL_AI_TEAM_PASSWORD: 'court' }), /12 caractères/);
  const env = { ...serverEnv(), LOCAL_AI_TEAM_TOKEN: token };
  assert.equal(createAuth(env).host, '0.0.0.0');
  assert.deepEqual(env, { LOCAL_AI_TEAM_MODE: 'server' });
});

test('five failures block even the right password until the window ends', async () => {
  let time = 1_000_000;
  const auth = createAuth(serverEnv(), { clock: () => time });
  const req = { headers: {}, socket: { remoteAddress: '192.0.2.1' } };
  // Parallel attempts cannot exceed the limit.
  const results = await Promise.all(Array.from({ length: 7 }, () => auth.login(req, 'faux')));
  assert.equal(results.filter(result => result.retryAfter).length, 2);
  assert.deepEqual(await auth.login(req, password), { ok: false, retryAfter: 900 });
  time += 15 * 60_000;
  assert.equal((await auth.login(req, password)).ok, true);
});

test('the service refuses to start with an unsafe configuration', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-auth-start-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const start = extra => spawnSync(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, LOCAL_AI_TEAM_DATA_DIR: dir, LOCAL_AI_TEAM_MODE: '', LOCAL_AI_TEAM_PASSWORD: '', LOCAL_AI_TEAM_HOST: '', ...extra },
    encoding: 'utf8', timeout: 10_000,
  });
  for (const [extra, message] of [
    [{ LOCAL_AI_TEAM_MODE: 'server' }, /LOCAL_AI_TEAM_PASSWORD/],
    [{ LOCAL_AI_TEAM_MODE: 'server', LOCAL_AI_TEAM_PASSWORD: 'court' }, /12 caractères/],
    [{ LOCAL_AI_TEAM_HOST: '0.0.0.0' }, /sans authentification/],
  ]) {
    const result = start(extra);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});

test('the server mode protects every API route and serves the MCP client with a token', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-auth-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  Object.assign(process.env, serverEnv(), { LOCAL_AI_TEAM_DATA_DIR: join(dir, 'data'), LOCAL_AI_TEAM_TOKEN: token });
  const { server } = await import('../server.mjs');
  assert.equal(process.env.LOCAL_AI_TEAM_PASSWORD, undefined);
  assert.equal(process.env.LOCAL_AI_TEAM_TOKEN, undefined);

  const host = 'team.example.test';
  const call = (method, url, { headers = {}, body = undefined, ip = '192.0.2.10' } = {}) => new Promise(done => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [body]), { method, url, headers: { host, ...headers }, socket: { remoteAddress: ip } });
    const sent = {};
    server.emit('request', req, {
      setHeader(name, value) { sent[name] = value; },
      writeHead(status, head) { this.status = status; Object.assign(sent, head); },
      write() {},
      end(text) { done({ status: this.status, headers: sent, text: String(text ?? '') }); },
    });
  });
  const json = { origin: 'https://' + host, 'content-type': 'application/json' };
  const post = (url, payload, options = {}) => call('POST', url, { ...options, headers: { ...json, ...options.headers }, body: JSON.stringify(payload) });

  assert.equal((await call('GET', '/')).status, 200);
  for (const url of ['/api/state', '/api/projects', '/api/patch', '/api/memory/export', '/api/memory/context', '/api/memory', '/api/task', '/api/events']) {
    assert.equal((await call('GET', url)).status, 401, url);
  }
  assert.equal((await post('/api/action', { action: 'project', name: 'Intrus' })).status, 401);
  assert.equal((await post('/api/login', { password }, { headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal((await post('/api/login', { password: 'faux' })).status, 401);

  const plain = await post('/api/login', { password }, { headers: { origin: 'http://' + host } });
  assert.doesNotMatch(plain.headers['Set-Cookie'], /Secure/);
  const login = await post('/api/login', { password }, { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(login.status, 200);
  for (const attribute of [/HttpOnly/, /SameSite=Strict/, /Secure/]) assert.match(login.headers['Set-Cookie'], attribute);
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  const session = { headers: { cookie } };

  const created = await post('/api/action', { action: 'project', name: 'Distant' }, session);
  assert.equal(created.status, 200, created.text);
  const project = JSON.parse(created.text).id;
  const state = await call('GET', '/api/state', session);
  assert.equal(state.status, 200);
  assert.equal(JSON.parse(state.text).serverMode, true);
  assert.equal((await call('GET', '/api/projects', session)).status, 200);
  assert.equal((await call('GET', '/api/memory/export?project=' + project, session)).status, 200);
  // Authenticated, the request reaches the route, which has no such diff.
  assert.match((await call('GET', '/api/patch', session)).text, /Diff introuvable/);
  const chosen = await post('/api/action', { action: 'chooseFolder' }, session);
  assert.equal(chosen.status, 400);
  assert.match(chosen.text, /mode serveur/);

  const stream = Object.assign(new EventEmitter(), { method: 'GET', url: '/api/events', headers: { host, cookie } });
  let streamStatus;
  let ended = false;
  server.emit('request', stream, { writeHead(status) { streamStatus = status; }, write() {}, end() { ended = true; } });
  assert.equal(streamStatus, 200);
  assert.equal((await post('/api/logout', {}, session)).status, 200);
  assert.equal(ended, true, 'la déconnexion ferme le flux de la session');
  stream.emit('close');
  assert.equal((await call('GET', '/api/state', session)).status, 401);

  const { handle } = await import('../mcp-server.mjs');
  process.env.LOCAL_AI_TEAM_URL = 'https://' + host + '/';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    const result = await call(options?.method || 'GET', target.pathname + target.search, {
      headers: Object.fromEntries(Object.entries(options?.headers || {}).map(([name, value]) => [name.toLowerCase(), value])),
      body: options?.body,
    });
    return new Response(result.text, { status: result.status });
  });
  const tool = async () => (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'propose_lesson', arguments: { project: 'Distant', text: 'Les dates sont en UTC.' } } })).result;
  const anonymous = await tool();
  assert.equal(anonymous.isError, true);
  assert.match(anonymous.content[0].text, /LOCAL_AI_TEAM_TOKEN/);
  process.env.LOCAL_AI_TEAM_TOKEN = token;
  const proposed = await tool();
  assert.equal(proposed.isError, undefined, proposed.content[0].text);

  const attacker = { ip: '192.0.2.66' };
  for (let index = 0; index < 5; index++) {
    assert.equal((await call('GET', '/api/state', { ...attacker, headers: { authorization: 'Bearer faux' } })).status, 401);
  }
  const blocked = await post('/api/login', { password }, attacker);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers['Retry-After']) > 0);
  assert.equal((await call('GET', '/api/state', { ...attacker, headers: { authorization: 'Bearer ' + token } })).status, 429);
});
