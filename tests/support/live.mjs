import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { supervise } from '../../dist/apps/worker/supervisor.js';

export async function live(t, options = {}, seed = undefined) {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const dir = await mkdtemp(join(tmpdir(), 'lat-live-'));
  if (seed) await seed(dir);
  const service = supervise({ ...process.env, PORT: String(port), LOCAL_AI_TEAM_MODE: 'local',
    LOCAL_AI_TEAM_DATA_DIR: dir, ...options });
  t.after(async () => {
    const exits = [service.api, service.worker].filter(c => c && c.exitCode === null && !c.signalCode).map(c => once(c, 'exit'));
    service.stop(0);
    await Promise.all(exits);
    await rm(dir, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + port;
  const get = path => fetch(origin + path, { signal: AbortSignal.timeout(1500) });
  async function ready() {
    const start = Date.now();
    do {
      try {
        const response = await get('/api/worker');
        if (response.status === 401 || (await response.json()).online) return;
      } catch { /* The process may still be starting. */ }
      await delay(100);
    } while (Date.now() - start < 20000);
    throw new Error('Worker non disponible.');
  }
  await ready();
  return { origin, service, get, ready };
}
