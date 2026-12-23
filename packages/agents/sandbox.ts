// Code mode sandbox: runs a script written by an agent against the capabilities API.
// By default the script runs in QuickJS compiled to WebAssembly, in a worker thread (sandbox-worker.ts):
// it has no network, file, process or module, only the API functions. A container without network can
// be chosen instead. In both, the script reaches the API only through JSON messages.
// Writes exposed by the API create proposals in the inbox; nothing leaves without validation.
import { errorMessage } from '../core/errors.js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { containerEngine } from '../development/containers.js';
import { command } from '../core/process.js';

export type Limits = { [limit in keyof typeof sandboxLimits]: number };
interface ContainerBackend {
  kind: 'container';
  engine: string;
  image: string;
  networkIsolated: boolean;
}

export const sandboxLimits = Object.freeze({ timeoutMs: 30_000, memoryMb: 256, maxCalls: 200, maxOutput: 400_000, maxResult: 20_000, maxLogs: 4_000 });
export const defaultSandboxImage = 'node:22-alpine';

// Executed inside the container. The first line received is { code, methods }; each API call goes out as
// { call, path, args } and comes back as { id, result } or { id, error }; the end is { done, result | error, logs }.
const runner = String.raw`'use strict';
const send = (message, after) => {
  let line;
  try { line = JSON.stringify(message); } catch (error) { line = JSON.stringify({ done: true, error: 'Résultat non sérialisable : ' + error.message, logs: [] }); }
  process.stdout.write(line + '\n', after);
};
const pending = new Map();
const logs = [];
let next = 0, buffer = '', started = false;
const finish = message => send({ ...message, logs }, () => process.exit(0));
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  for (let index = buffer.indexOf('\n'); index >= 0; index = buffer.indexOf('\n')) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (!started) { started = true; start(message); continue; }
    const waiting = pending.get(message.id);
    if (!waiting) continue;
    pending.delete(message.id);
    if ('error' in message) waiting.reject(new Error(message.error)); else waiting.resolve(message.result);
  }
});
function start({ code, methods }) {
  const api = {};
  for (const path of methods) {
    const [module, name] = path.split('.');
    (api[module] ||= Object.create(null))[name] = (...args) => new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      send({ call: id, path, args });
    });
  }
  for (const module of Object.values(api)) Object.freeze(module);
  const known = Object.keys(api).join(', ') || 'aucun';
  const guard = (target, label) => new Proxy(target, { get(object, key) {
    if (typeof key !== 'string' || Object.hasOwn(object, key) || key === 'then') return object[key];
    throw new Error(label + key + ' n’existe pas dans ce contexte. Modules disponibles : ' + known + '.');
  } });
  const facade = guard(Object.freeze(Object.assign(Object.create(null), Object.fromEntries(Object.entries(api).map(([module, methods]) => [module, guard(methods, 'api.' + module + '.')])))), 'api.');
  const log = (...values) => { if (logs.length < 200) logs.push(values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' ').slice(0, 500)); };
  const sandboxConsole = Object.freeze({ log, info: log, warn: log, error: log });
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  let script;
  try { script = new AsyncFunction('api', 'console', '"use strict";\n' + code); }
  catch (error) { finish({ done: true, error: 'Erreur de syntaxe : ' + error.message }); return; }
  script(facade, sandboxConsole).then(result => finish({ done: true, result: result === undefined ? null : result }),
    error => finish({ done: true, error: String(error && error.message || error).slice(0, 1000) }));
}`;

let cachedBackend: { key: string; date: number; backend: ContainerBackend } | undefined;
/**
 * Chooses where scripts run. LOCAL_AI_TEAM_SANDBOX: auto (default) or quickjs, container, or off.
 * The former process mode, whose network could not be cut, now runs in QuickJS.
 */
export async function sandboxBackend(env = process.env): Promise<ContainerBackend | { kind: 'quickjs'; networkIsolated: boolean }> {
  const mode = env.LOCAL_AI_TEAM_SANDBOX || 'auto';
  if (!['auto', 'quickjs', 'process', 'container', 'off'].includes(mode)) throw new Error('LOCAL_AI_TEAM_SANDBOX accepte auto, quickjs, container ou off.');
  if (mode === 'off') throw new Error('Le code mode est désactivé (LOCAL_AI_TEAM_SANDBOX=off).');
  if (mode !== 'container') return { kind: 'quickjs', networkIsolated: true };
  const image = env.LOCAL_AI_TEAM_SANDBOX_IMAGE || defaultSandboxImage;
  const key = image + '\0' + (env.LOCAL_AI_TEAM_CONTAINER_ENGINE || '');
  if (cachedBackend?.key === key && Date.now() - cachedBackend.date < 60_000) return cachedBackend.backend;
  try {
    const engine = await containerEngine();
    await command(engine, ['image', 'inspect', image], { timeout: 10_000 }).catch(() => {
      throw new Error('Image ' + image + ' absente. Charge-la avec ' + engine + ' pull ' + image + ', définis LOCAL_AI_TEAM_SANDBOX_IMAGE ou retire LOCAL_AI_TEAM_SANDBOX=container.');
    });
    const backend: ContainerBackend = { kind: 'container', engine, image, networkIsolated: true };
    cachedBackend = { key, date: Date.now(), backend };
    return backend;
  } catch (error) {
    throw new Error('Code mode indisponible : ' + errorMessage(error).split('\n')[0]);
  }
}

/** Lists the callable methods of a capabilities object as module.method paths. */
export function capabilityMethods(capabilities: object | null | undefined) {
  return Object.entries(capabilities || {}).flatMap(([module, methods]) => methods && typeof methods === 'object'
    ? Object.entries(methods).filter(([, value]) => typeof value === 'function').map(([name]) => module + '.' + name) : []);
}

const clip = (text: string, max: number) => text.length > max ? text.slice(0, max) + '\n… tronqué (' + text.length + ' caractères).' : text;

/**
 * Runs a script and returns its result, logs and measures. Throws with the script error, which the
 * caller can hand back to the agent.
 */
export async function runScript(code: string, capabilities: object, { env = process.env, limits = {} }: { env?: NodeJS.ProcessEnv, limits?: Partial<Limits> } = {}): Promise<{ result: unknown, text: string, logs: string[], calls: number, readChars: number, durationMs: number, backend: 'quickjs' | 'container', networkIsolated: boolean }> {
  const limit = { ...sandboxLimits, ...limits };
  const backend = await sandboxBackend(env);
  const methods = capabilityMethods(capabilities);
  const allowed = new Set(methods);
  const started = Date.now();
  const sandbox = backend.kind === 'container' ? startContainer(backend, limit, env) : startQuickJS(code, methods, limit);
  return new Promise((resolve, reject) => {
    let output = 0;
    let calls = 0;
    let readChars = 0;
    let settled = false;
    const stop = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sandbox.kill();
      reject(new Error(message));
    };
    const timer = setTimeout(() => stop('Délai dépassé : le script a été arrêté après ' + Math.round(limit.timeoutMs / 1000) + ' s.'), limit.timeoutMs);
    timer.unref?.();
    const write = (message: object) => { if (!settled) sandbox.send(message); };
    async function answer({ call, path, args: params }: { call: number; path: string; args: unknown }) {
      if (++calls > limit.maxCalls) return stop('Trop d’appels à l’API : la limite est de ' + limit.maxCalls + ' par script.');
      if (!allowed.has(path)) return write({ id: call, error: 'Fonction inconnue ou non autorisée : ' + path + '.' });
      const [module, method] = path.split('.');
      try {
        const value = await (capabilities as Record<string, Record<string, (...args: unknown[]) => unknown>>)[module][method](...(Array.isArray(params) ? params : []));
        const serialized = JSON.stringify(value ?? null);
        readChars += serialized.length;
        write({ id: call, result: value ?? null });
      } catch (error) {
        write({ id: call, error: errorMessage(error).slice(0, 1000) });
      }
    }
    sandbox.onLine(line => {
      if (settled) return;
      output += line.length;
      if (output > limit.maxOutput) return stop('Sortie trop volumineuse : le script a dépassé ' + limit.maxOutput + ' caractères.');
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.call) { void answer(message); return; }
      if (!message.done) return;
      if (/^(out of memory|InternalError: out of memory)/i.test(message.error || '')) return stop(memoryError(limit));
      if (/^interrupted$/i.test(message.error || '')) return stop('Délai dépassé : le script a été arrêté après ' + Math.round(limit.timeoutMs / 1000) + ' s.');
      settled = true;
      clearTimeout(timer);
      sandbox.kill();
      const logs = (Array.isArray(message.logs) ? message.logs : []).map(String);
      if (message.error) return reject(Object.assign(new Error(message.error), { logs }));
      const text = clip(typeof message.result === 'string' ? message.result : JSON.stringify(message.result, null, 1), limit.maxResult);
      resolve({ result: message.result, text, logs: clip(logs.join('\n'), limit.maxLogs).split('\n'), calls, readChars,
        durationMs: Date.now() - started, backend: backend.kind, networkIsolated: backend.networkIsolated });
    });
    sandbox.onEnd(stop);
    if (backend.kind === 'container') write({ code, methods });
  });
}

const memoryError = (limit: Limits) => 'Mémoire dépassée : le script a été arrêté (' + limit.memoryMb + ' Mo).';

/**
 * Each sandbox sends the script messages as JSON strings to `onLine`, receives the API answers with
 * `send`, reports an end without result to `onEnd` and is stopped by `kill`.
 */

type SandboxChannel = { send(message: object): void, onLine(handler: (line: string) => void): void,
  onEnd(handler: (message: string) => void): void, kill(): void };
function startQuickJS(code: string, methods: string[], limit: Limits): SandboxChannel {
  const worker = new Worker(new URL('./sandbox-worker.js', import.meta.url), {
    workerData: { code, methods, memoryMb: limit.memoryMb, timeoutMs: limit.timeoutMs },
    // The worker itself only holds the API messages: QuickJS memory is bounded inside, by memoryMb.
    resourceLimits: { maxOldGenerationSizeMb: 64 + Math.ceil(limit.maxOutput / 100_000) },
    env: {}, stdout: true, stderr: true,
  });
  return {
    send: message => worker.postMessage(message),
    onLine: handler => worker.on('message', line => handler(String(line))),
    onEnd: handler => {
      worker.on('error', (error: Error & { code?: string }) => handler(/ERR_WORKER_OUT_OF_MEMORY|out of memory/i.test(error.message) ? memoryError(limit)
        : error.code === 'ERR_MODULE_NOT_FOUND' ? 'Code mode indisponible : QuickJS n’est pas installé. Lance npm ci dans le dossier de Local AI Team.'
          : 'Impossible de lancer le bac à sable : ' + error.message));
      worker.on('exit', code => handler('Le script s’est arrêté sans résultat (code ' + code + ').'));
    },
    kill: () => void worker.terminate(),
  };
}

function startContainer(backend: ContainerBackend, limit: Limits, env: NodeJS.ProcessEnv): SandboxChannel {
  const name = 'local-ai-team-script-' + randomUUID().slice(0, 12);
  // Node also runs under its permission model: no file, child process, worker or addon.
  const child = spawn(backend.engine, ['run', '--rm', '-i', '--name', name, '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--pids-limit=64', '--memory=' + (limit.memoryMb + 64) + 'm', '--cpus=1', '--user=65534:65534',
    backend.image, 'node', '--permission', '--max-old-space-size=' + limit.memoryMb, '-e', runner], {
    env: { PATH: env.PATH || process.env.PATH, HOME: env.HOME || process.env.HOME,
      ...(env.DOCKER_HOST ? { DOCKER_HOST: env.DOCKER_HOST } : {}), ...(env.CONTAINER_HOST ? { CONTAINER_HOST: env.CONTAINER_HOST } : {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errors = '';
  let outOfMemory = false;
  child.stderr.setEncoding('utf8').on('data', chunk => {
    if (/heap out of memory|Allocation failed/i.test(chunk)) outOfMemory = true;
    errors = (errors + chunk).slice(-2000);
  });
  child.stdin.on('error', () => {});
  return {
    send: message => child.stdin.write(JSON.stringify(message) + '\n'),
    onLine: handler => {
      let buffer = '';
      child.stdout.setEncoding('utf8').on('data', chunk => {
        buffer += chunk;
        for (let index = buffer.indexOf('\n'); index >= 0; index = buffer.indexOf('\n')) {
          handler(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
        }
        // A line that never ends still counts towards the output limit.
        if (buffer.length > limit.maxOutput) handler(buffer);
      });
    },
    onEnd: handler => {
      child.on('error', error => handler('Impossible de lancer le bac à sable : ' + error.message));
      child.on('close', code => handler(outOfMemory || code === 137 ? memoryError(limit)
        : 'Le script s’est arrêté sans résultat (code ' + code + ').' + (errors.trim() ? ' ' + errors.trim().split('\n').slice(-3).join(' ') : '')));
    },
    kill: () => {
      child.kill('SIGKILL');
      void command(backend.engine, ['rm', '-f', name], { timeout: 8000 }).catch(() => {});
    },
  };
}
