import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAuth } from '../../packages/core/auth.js';
import { asError } from '../../packages/core/errors.js';
import { logEvent } from '../../packages/core/log.js';
import { createVideoReader } from '../../packages/communication/video.js';
import { acceptsHost, responseHeaders, refusal } from './reads.js';
import { createStreams } from './events.js';
import { diagnose, type Outage } from './outage.js';

const auth = createAuth(process.env);
const port = Number(process.env.PORT || 4317);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const data = resolve(process.env.LOCAL_AI_TEAM_DATA_DIR || process.env.ATELIER_DATA_DIR || join(root, '.data'));
const streams = createStreams();
const pending = new Map();
let status = { online: false, at: 0 };
let outage: Outage | undefined;
// Counted in ticks of this process rather than by the clock: after a sleep of the machine, both services wake
// together and the worker is not reported as frozen for the time they slept.
const tick = 5000, silentTicks = 6;
let ticks = 0;
setInterval(() => { ticks++; }, tick).unref();
const online = () => status.online && ticks < silentTicks;
process.on('message',  (message: { type?: string, at?: number, id?: string, outage?: Outage }) => {
  if (message.type === 'change') return streams.announceChange();
  if (message.type === 'status') {
    status = { ...message, at: message.at ?? Date.now(), online: true };
    ticks = 0;
    return;
  }
  if (message.type === 'offline' || message.type === 'online') {
    status.online = message.type === 'online';
    // The first status follows within seconds: until then, the age of the previous worker's must not count.
    ticks = 0;
    outage = message.outage;
    if (!status.online) for (const item of pending.values()) item.finish({ error: 'Worker interrompu.' });
    streams.announceChange();
    return;
  }
  pending.get(message.id)?.finish(message);
});

const call = (operation: string) => (...args: unknown[]) => new Promise<any>((resolve, reject) => {
  const id = randomUUID();
  const started = Date.now();
  const timer = setTimeout(() => finish({ error: 'Délai du worker dépassé.' }), 600_000);
  function finish({ error, value = undefined }: { error: string; value?: unknown }) {
    clearTimeout(timer);
    pending.delete(id);
    const unavailable = /Worker |Délai du worker/.test(error);
    // Reads are frequent and change nothing: they are logged only when the worker does not answer.
    if (operation === 'dispatch' || unavailable) logEvent('request.end', { request: id, action: operation === 'dispatch' ? (args[0] as { action?: string })?.action : operation,
      result: unavailable ? 'unavailable' : error ? 'refused' : 'ok', durationMs: Date.now() - started });
    if (error) reject(Object.assign(new Error(error), { statusCode: unavailable ? 503 : 400 }));
    else resolve(value);
  }
  pending.set(id, { finish });
  process.send!({ id, operation, args: args.map(arg => arg instanceof URLSearchParams ? arg.toString() : arg) },
    error => { if (error) finish({ error: error.message }); });
});

const reads = {
  session(cookie: string) {
    return { status: 200, body: { mode: auth.serverMode ? 'server' : 'local',
      authenticated: !auth.serverMode || auth.check({ headers: { cookie } }).ok } };
  },
  projects: call('projects'), memory: call('memory'), task: call('task'), missions: call('missions'),
};
const { createApi } = await import(new URL('./src/main.js', import.meta.url).href);
const app = await createApi({
  auth, reads, port, streams, refusal, responseHeaders, publicDir: join(root, 'apps/web/dist'),
  acceptsHost: (host: string | undefined) => acceptsHost(auth, port, host),
  boardAvailable: existsSync(join(root, 'apps/web/dist/missions.html')),
  workerStatus: () => ({ ...status, online: online(),
    // Without any news yet, the worker is starting for the first time.
    ...(online() || !status.at && !outage ? {} : { outage: diagnose(outage, Date.now() - (ticks - silentTicks) * tick) }) }),
  restartWorker() {
    if (online() || !status.at && !outage) return false;
    process.send!({ type: 'restart' });
    return true;
  },
  snapshot: call('snapshot'), dispatch: call('dispatch'), exportMemory: call('exportMemory'),
  contextFor: call('contextFor'), completeGoogle: call('completeGoogle'), findPatch: call('findPatch'),
  async serveVideo(req: IncomingMessage, res: ServerResponse, reply: (status: number, body: unknown) => void) {
    const project = await call('videoProject')(new URL(req.url!, 'http://localhost').searchParams.get('project'));
    return createVideoReader(data, () => ({ projects: project ? [project] : [] }))(req, res, reply);
  },
});
// Behind the development server, the public port and the one listened to differ (scripts/dev.mjs).
const listenPort = Number(process.env.LOCAL_AI_TEAM_LISTEN_PORT) || port;
try {
  await app.listen(listenPort, auth.host);
} catch (error) {
  if (asError(error).code !== 'EADDRINUSE') throw error;
  console.error('Local AI Team · le port ' + listenPort + ' est déjà utilisé. Le service tourne peut-être déjà : ouvre http://127.0.0.1:' + listenPort +
    '. Sinon, choisis un autre port, par exemple « PORT=' + (listenPort + 1) + ' npm start ».');
  process.exit(1);
}
console.log('Local AI Team · ' + (auth.serverMode ? 'à l’écoute sur ' + auth.host + ':' + port : 'ouvre http://127.0.0.1:' + port));
process.send!({ type: 'ready' });
const shutdown = () => app.close().finally(() => process.exit(0));
process.once('disconnect', shutdown);
process.once('SIGTERM', shutdown);
