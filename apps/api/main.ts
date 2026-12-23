import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAuth } from '../../packages/core/auth.js';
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
const silence = 30_000;
const online = () => status.online && Date.now() - status.at < silence;
process.on('message',  (message: { type?: string, at?: number, id?: string, outage?: Outage }) => {
  if (message.type === 'change') return streams.announceChange();
  if (message.type === 'status') {
    status = { ...message, at: message.at ?? Date.now(), online: true };
    return;
  }
  if (message.type === 'offline' || message.type === 'online') {
    status.online = message.type === 'online';
    // The first status follows within seconds: until then, the age of the previous worker's must not count.
    if (status.online) status.at = Date.now();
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
    ...(online() || !status.at && !outage ? {} : { outage: diagnose(outage, status.at + silence) }) }),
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
await app.listen(Number(process.env.LOCAL_AI_TEAM_LISTEN_PORT) || port, auth.host);
console.log('Local AI Team · ' + auth.host + ':' + port);
process.send!({ type: 'ready' });
const shutdown = () => app.close().finally(() => process.exit(0));
process.once('disconnect', shutdown);
process.once('SIGTERM', shutdown);
