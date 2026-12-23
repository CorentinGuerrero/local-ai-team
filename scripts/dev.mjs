// Development mode: Vite serves the interface on the public address and forwards the API to the service,
// which listens on an internal port. The service keeps the public port as its own, so its host and
// origin checks, its cookies and its OAuth callback behave as with `npm start`.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { watch } from 'node:fs';
import { createServer as createSocket } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createLogger, createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.PORT || 4318);
const data = resolve(process.env.LOCAL_AI_TEAM_DATA_DIR || process.env.ATELIER_DATA_DIR || join(root, '.data-dev'));
const origin = 'http://127.0.0.1:' + port;
const log = (name, text) => console.log('[' + name + '] ' + text);

async function freePort() {
  const socket = createSocket().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port: free } = /** @type {import('node:net').AddressInfo} */ (socket.address());
  socket.close();
  await once(socket, 'close');
  return free;
}

const running = new Set();
function run(args, options = {}) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', ...options });
  running.add(child);
  child.once('exit', () => running.delete(child));
  return child;
}
const succeeds = async args => (await once(run(args), 'exit'))[0] === 0;

let stopping = false;
let service;
let web;

async function stopService() {
  if (!service || service.exitCode !== null || service.signalCode) return;
  const exited = once(service, 'exit');
  service.kill('SIGTERM');
  await exited;
}

async function startService() {
  const child = service = run(['dist/apps/worker/server.js'], {
    env: { ...process.env, PORT: String(port), LOCAL_AI_TEAM_LISTEN_PORT: String(internalPort),
      LOCAL_AI_TEAM_DATA_DIR: data, LOCAL_AI_TEAM_LOG_PREFIX: '1' },
  });
  child.once('exit', code => {
    if (!stopping && child === service && code) log('dev', 'Le service s’est arrêté (code ' + code + '). Il repartira à la prochaine modification.');
  });
  // An open port is not enough: the worker answers through the API once its database is ready.
  while (!stopping && child === service && child.exitCode === null && !child.signalCode) {
    const response = await fetch(origin + '/api/worker', { signal: AbortSignal.timeout(2000) }).catch(() => undefined);
    // Server mode asks for a session: the API answers, the interface shows the rest.
    if (response?.status === 401) return log('api', 'API prête, connexion requise.');
    if (response?.ok && (await response.json()).online) return log('worker', 'En ligne. Données : ' + data);
    await delay(150);
  }
}

let building = false;
let pending = false;
async function rebuild() {
  pending = true;
  if (building) return;
  building = true;
  try {
    while (pending && !stopping) {
      pending = false;
      // Nothing is written after a type error, so the running service stays on the last valid build.
      if (!await succeeds(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.dev.json'])) {
        if (!stopping) log('dev', service ? 'Compilation en échec. Le service garde la version précédente.' : 'Compilation en échec. Le service démarrera après correction.');
        continue;
      }
      if (pending || stopping || !await succeeds(['scripts/copy-assets.mjs'])) continue;
      await stopService();
      if (!stopping) void startService();
    }
  } finally {
    building = false;
  }
}

let timer;
function watchSources(directory) {
  return watch(join(root, directory), { recursive: true }, (event, file) => {
    if (!file || String(file).split(sep).includes('node_modules') || !/\.(?:ts|sql|py|json|css|html)$/.test(String(file))) return;
    clearTimeout(timer);
    timer = setTimeout(() => { log('dev', 'Modification de ' + join(directory, String(file)) + '.'); void rebuild(); }, 200);
  });
}

const watchers = [];
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  const children = [...running];
  const exits = children.map(child => once(child, 'exit'));
  for (const child of children) child.kill('SIGTERM');
  await Promise.all([...exits, web?.close()]);
  process.exit(code);
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());

const internalPort = await freePort();
const logger = createLogger('info', { prefix: '[web]' });
const { error } = logger;
// The service is briefly unreachable at each restart: the interface already shows it.
logger.error = (message, options) => { if (!/proxy error/.test(message)) error(message, options); };
const forward = {
  target: 'http://127.0.0.1:' + internalPort,
  configure(proxy) {
    // An HTTP error would end the event stream for good; a cut connection makes the browser retry.
    proxy.on('error', (_, req, res) => { res.destroy?.(); });
  },
};
try {
  web = await createServer({
    configFile: join(root, 'apps/web/vite.config.mjs'), root: join(root, 'apps/web'), customLogger: logger, clearScreen: false,
    server: { host: '127.0.0.1', port, strictPort: true, proxy: { '/api': forward, '/oauth': forward } },
    plugins: [{
      name: 'static-reload',
      handleHotUpdate({ file, server }) {
        if (file.startsWith(join(root, 'apps/web/static') + sep)) server.ws.send({ type: 'full-reload' });
      },
    }],
  });
  await web.listen();
} catch (caught) {
  log('dev', /already in use/.test(String(caught)) ? 'Le port ' + port + ' est déjà utilisé. Arrête l’autre service ou choisis un port : PORT=4400 npm run dev' : String(caught));
  await stop(1);
}
watchers.push(...['apps/api', 'apps/worker', 'apps/mcp', 'packages'].map(watchSources));
log('web', 'Interface prête : ' + origin);
log('dev', 'Ctrl+C pour tout arrêter.');
await rebuild();
