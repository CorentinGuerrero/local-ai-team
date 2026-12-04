// Code mode sandbox: runs a script written by an agent against the capabilities API.
// The script never touches the service: it runs in a container without network, or in a separate Node
// process under the permission model, and reaches the API only through JSON lines on stdin/stdout.
// Writes exposed by the API create proposals in the inbox; nothing leaves without validation.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { containerEngine } from './containers.mjs';
import { command } from './process.mjs';

export const sandboxLimits = Object.freeze({ timeoutMs: 30_000, memoryMb: 256, maxCalls: 200, maxOutput: 400_000, maxResult: 20_000, maxLogs: 4_000 });
export const defaultSandboxImage = 'node:22-alpine';

// Executed inside the sandbox. The first line received is { code, methods }; each API call goes out as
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

// Node can block the network of a process only from versions that ship --allow-net.
export const processNetworkIsolation = () => process.allowedNodeEnvironmentFlags.has('--allow-net');

let cachedBackend;
/** Chooses where scripts run. LOCAL_AI_TEAM_SANDBOX: auto (default), container, process or off. */
export async function sandboxBackend(env = process.env) {
  const mode = env.LOCAL_AI_TEAM_SANDBOX || 'auto';
  if (!['auto', 'container', 'process', 'off'].includes(mode)) throw new Error('LOCAL_AI_TEAM_SANDBOX accepte auto, container, process ou off.');
  if (mode === 'off') throw new Error('Le code mode est désactivé (LOCAL_AI_TEAM_SANDBOX=off).');
  const image = env.LOCAL_AI_TEAM_SANDBOX_IMAGE || defaultSandboxImage;
  const key = mode + '\0' + image + '\0' + (env.LOCAL_AI_TEAM_CONTAINER_ENGINE || '');
  if (cachedBackend?.key === key && Date.now() - cachedBackend.date < 60_000) return cachedBackend.backend;
  let backend;
  let containerError = '';
  if (mode !== 'process') {
    try {
      const engine = await containerEngine();
      await command(engine, ['image', 'inspect', image], { timeout: 10_000 }).catch(() => {
        throw new Error('Image ' + image + ' absente. Charge-la avec ' + engine + ' pull ' + image + ' ou définis LOCAL_AI_TEAM_SANDBOX_IMAGE.');
      });
      backend = { kind: 'container', engine, image, networkIsolated: true };
    } catch (error) {
      if (mode === 'container') throw new Error('Code mode indisponible : ' + error.message);
      containerError = error.message.split('\n')[0];
    }
  }
  if (!backend && (mode === 'process' || processNetworkIsolation())) backend = { kind: 'process', networkIsolated: processNetworkIsolation() };
  if (!backend) {
    throw new Error('Code mode indisponible : ' + containerError + ' Sans conteneur, cette version de Node ne peut pas couper le réseau d’un script. ' +
      'Définis LOCAL_AI_TEAM_SANDBOX=process pour l’activer quand même (voir SECURITY.md).');
  }
  cachedBackend = { key, date: Date.now(), backend };
  return backend;
}

/** Lists the callable methods of a capabilities object as module.method paths. */
export function capabilityMethods(capabilities) {
  return Object.entries(capabilities || {}).flatMap(([module, methods]) => methods && typeof methods === 'object'
    ? Object.entries(methods).filter(([, value]) => typeof value === 'function').map(([name]) => module + '.' + name) : []);
}

const clip = (text, max) => text.length > max ? text.slice(0, max) + '\n… tronqué (' + text.length + ' caractères).' : text;

/**
 * Runs a script and returns its result, logs and measures. Throws with the script error, which the
 * caller can hand back to the agent.
 * @returns {Promise<{ result: unknown, text: string, logs: string[], calls: number, readChars: number, durationMs: number, backend: string, networkIsolated: boolean }>}
 */
export async function runScript(code, capabilities, { env = process.env, limits = {} } = {}) {
  const limit = { ...sandboxLimits, ...limits };
  const backend = await sandboxBackend(env);
  const methods = capabilityMethods(capabilities);
  const allowed = new Set(methods);
  const started = Date.now();
  const workdir = await mkdtemp(join(tmpdir(), 'local-ai-team-script-'));
  const name = 'local-ai-team-script-' + randomUUID().slice(0, 12);
  // The permission model applies in both backends: no file, child process, worker or addon.
  const nodeArgs = ['--permission', '--max-old-space-size=' + limit.memoryMb, '-e', runner];
  const [file, args, options] = backend.kind === 'container'
    ? [backend.engine, ['run', '--rm', '-i', '--name', name, '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--pids-limit=64', '--memory=' + (limit.memoryMb + 64) + 'm', '--cpus=1', '--user=65534:65534',
      backend.image, 'node', ...nodeArgs], { env: { PATH: env.PATH || process.env.PATH, HOME: env.HOME || process.env.HOME,
        ...(env.DOCKER_HOST ? { DOCKER_HOST: env.DOCKER_HOST } : {}), ...(env.CONTAINER_HOST ? { CONTAINER_HOST: env.CONTAINER_HOST } : {}) } }]
    : [process.execPath, nodeArgs, { env: {}, cwd: workdir }];
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(file, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
      let buffer = '';
      let output = 0;
      let calls = 0;
      let readChars = 0;
      let errors = '';
      let outOfMemory = false;
      let settled = false;
      const stop = message => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.kill('SIGKILL');
        if (backend.kind === 'container') void command(backend.engine, ['rm', '-f', name], { timeout: 8000 }).catch(() => {});
        reject(new Error(message));
      };
      const timer = setTimeout(() => stop('Délai dépassé : le script a été arrêté après ' + Math.round(limit.timeoutMs / 1000) + ' s.'), limit.timeoutMs);
      timer.unref?.();
      const write = message => { if (!settled) child.stdin.write(JSON.stringify(message) + '\n'); };
      async function answer({ call, path, args: params }) {
        if (++calls > limit.maxCalls) return stop('Trop d’appels à l’API : la limite est de ' + limit.maxCalls + ' par script.');
        if (!allowed.has(path)) return write({ id: call, error: 'Fonction inconnue ou non autorisée : ' + path + '.' });
        const [module, method] = path.split('.');
        try {
          const value = await capabilities[module][method](...(Array.isArray(params) ? params : []));
          const serialized = JSON.stringify(value ?? null);
          readChars += serialized.length;
          write({ id: call, result: value ?? null });
        } catch (error) {
          write({ id: call, error: String(error?.message || error).slice(0, 1000) });
        }
      }
      child.stdout.setEncoding('utf8').on('data', chunk => {
        output += chunk.length;
        if (output > limit.maxOutput) return stop('Sortie trop volumineuse : le script a dépassé ' + limit.maxOutput + ' caractères.');
        buffer += chunk;
        for (let index = buffer.indexOf('\n'); index >= 0; index = buffer.indexOf('\n')) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          let message;
          try { message = JSON.parse(line); } catch { continue; }
          if (message.call) { void answer(message); continue; }
          if (!message.done || settled) continue;
          settled = true;
          clearTimeout(timer);
          const logs = (Array.isArray(message.logs) ? message.logs : []).map(String);
          if (message.error) return reject(Object.assign(new Error(message.error), { logs }));
          const text = clip(typeof message.result === 'string' ? message.result : JSON.stringify(message.result, null, 1), limit.maxResult);
          resolve({ result: message.result, text, logs: clip(logs.join('\n'), limit.maxLogs).split('\n'), calls, readChars,
            durationMs: Date.now() - started, backend: backend.kind, networkIsolated: backend.networkIsolated });
        }
      });
      child.stderr.setEncoding('utf8').on('data', chunk => {
        if (/heap out of memory|Allocation failed|ERR_WORKER_OUT_OF_MEMORY/i.test(chunk)) outOfMemory = true;
        errors = (errors + chunk).slice(-2000);
      });
      child.stdin.on('error', () => {});
      child.on('error', error => stop('Impossible de lancer le bac à sable : ' + error.message));
      child.on('close', code => {
        if (settled) return;
        const memory = outOfMemory || code === 137;
        stop(memory ? 'Mémoire dépassée : le script a été arrêté (' + limit.memoryMb + ' Mo).'
          : 'Le script s’est arrêté sans résultat (code ' + code + ').' + (errors.trim() ? ' ' + errors.trim().split('\n').slice(-3).join(' ') : ''));
      });
      write({ code, methods });
    });
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
}
