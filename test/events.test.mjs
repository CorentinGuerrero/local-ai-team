import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

test('the event stream announces state changes once per burst and stops on disconnect', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-events-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.LOCAL_AI_TEAM_DATA_DIR = join(dir, 'data');
  const { server } = await import('../server.mjs');
  const headers = { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' };
  const act = payload => new Promise(done => {
    const req = Object.assign(Readable.from([JSON.stringify(payload)]), { method: 'POST', url: '/api/action', headers });
    server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { done([this.status, JSON.parse(body)]); } });
  });
  const stream = Object.assign(new EventEmitter(), { method: 'GET', url: '/api/events', headers });
  const chunks = [];
  const res = { writeHead(status, head) { this.status = status; this.head = head; }, write(chunk) { chunks.push(chunk); } };
  server.emit('request', stream, res);
  await delay(10);
  assert.equal(res.status, 200);
  assert.match(res.head['Content-Type'], /text\/event-stream/);
  assert.match(chunks.join(''), /^retry: 2000\nevent: change\ndata: \d+\n\n$/);

  chunks.length = 0;
  const [status, { id: project }] = await act({ action: 'project', name: 'Flux' });
  assert.equal(status, 200);
  await act({ project, action: 'memory', notes: 'Contexte.' });
  await delay(250);
  assert.equal(chunks.filter(chunk => chunk.startsWith('event: change')).length, 1, 'les changements rapprochés produisent un seul événement');

  stream.emit('close');
  chunks.length = 0;
  await act({ action: 'project', name: 'Après fermeture' });
  await delay(250);
  assert.deepEqual(chunks, []);
});
