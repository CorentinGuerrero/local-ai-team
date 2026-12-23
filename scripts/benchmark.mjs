import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStateStore } from '../dist/packages/database/storage.js';

const dir = await mkdtemp(join(tmpdir(), 'lat-benchmark-'));
Object.assign(process.env, { LOCAL_AI_TEAM_DATA_DIR: dir, LOCAL_AI_TEAM_MODE: 'local', PORT: '4317' });
try {
  const store = openStateStore(dir, { worker: true });
  const state = store.load();
  const date = '2026-01-01T10:00:00.000Z';
  for (let i = 0; i < 10; i++) state.projects.push({ id: 'p' + i, name: 'Projet ' + i, modules: ['dev'] });
  for (let i = 0; i < 1000; i++) state.tasks.push({
    id: 't' + i, project: 'p' + (i % 10), date, kind: 'code', title: 'Mission ' + i, events: [{ date, label: 'Création' }],
    status: 'queued', order: i, repos: [],
  });
  store.save(state);
  const claims = state.tasks.slice(0, 100).map(task => {
    const start = performance.now();
    const claim = store.leases.claim('tasks', task.id);
    const ms = performance.now() - start;
    if (!claim) throw new Error('Réservation impossible');
    store.leases.release(claim);
    return ms;
  }).sort((a,b) => a-b);
  store.close();
  const started = performance.now();
  const { app } = await import('../tests/support/api.mjs');
  const ready = performance.now();
  const bytes = {};
  try {
    for (const url of ['/api/state', '/api/v1/workspace?page=work&project=p0', '/api/v1/missions?project=p0']) {
      const response = await app.inject({ url, headers: { host: 'localhost:4317' } });
      if (response.statusCode !== 200) throw new Error(response.body);
      bytes[url] = response.rawPayload.length;
    }
    console.log(JSON.stringify({ node: process.version, embeddedStartupMs: Math.round(ready-started),
      rssMiB: Math.round(process.memoryUsage.rss()/1048576), bytes,
      claimMedianUs: Math.round(claims[49]*1000), claimP95Us: Math.round(claims[94]*1000) }, null, 2));
  } finally {
    await app.close();
    const { store: runtimeStore } = await import('../tests/support/api.mjs');
    runtimeStore.close();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
