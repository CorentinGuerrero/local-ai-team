import assert from 'node:assert/strict';
import { once } from 'node:events';
import { localRequest } from '../support/http.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

test('the event stream announces state changes once per burst and stops on disconnect', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-events-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.LOCAL_AI_TEAM_DATA_DIR = join(dir, 'data');
  const { app } = await import('../support/api.mjs');
  const act = payload => localRequest(app)('/api/action', payload);
  const res = await app.inject({ url: '/api/events', headers: { host: 'localhost:4317' }, payloadAsStream: true });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /text\/event-stream/);
  const stream = res.stream();
  const chunks = [];
  stream.on('data', chunk => chunks.push(chunk.toString()));
  await once(stream, 'data');
  assert.match(chunks.join(''), /^retry: 2000\nevent: change\ndata: \d+\n\n$/);

  chunks.length = 0;
  const [status, { id: project }] = await act({ action: 'project', name: 'Flux' });
  assert.equal(status, 200);
  await act({ project, action: 'memory', notes: 'Contexte.' });
  await delay(250);
  assert.equal(chunks.filter(chunk => chunk.startsWith('event: change')).length, 1, 'les changements rapprochés produisent un seul événement');

  stream.destroy();
  chunks.length = 0;
  await act({ action: 'project', name: 'Après fermeture' });
  await delay(250);
  assert.deepEqual(chunks, []);
});
