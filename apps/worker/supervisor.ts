import type { ChildProcess, Serializable } from 'node:child_process';
import { fork } from 'node:child_process';
import { createInterface } from 'node:readline';
import { logEvent } from '../../packages/core/log.js';

export function supervise(env = process.env) {
  let api: ChildProcess | undefined, worker: ChildProcess | undefined, stopping = false, ready = false;
  let lastStatus: Serializable | undefined;
  const workerEnv = { ...env };
  delete workerEnv.LOCAL_AI_TEAM_PASSWORD;
  delete workerEnv.LOCAL_AI_TEAM_TOKEN;
  const send = (child: ChildProcess | undefined, data: Serializable) => {
    if (child?.connected) child.send(data, () => {});
  };
  function stop(code: number) {
    if (stopping) return;
    stopping = true;
    if (code) process.exitCode = code;
    for (const child of [api, worker]) if (child?.exitCode === null) child.kill();
    setTimeout(() => {
      for (const child of [api, worker]) if (child?.exitCode === null) child.kill('SIGKILL');
    }, 5000).unref();
  }
  function launch(role: string) {
    if (stopping) return;
    const http = role === 'api';
    const child = fork(new URL(http ? '../api/main.js' : './main.js', import.meta.url), [], {
      env: http ? env : workerEnv, serialization: 'advanced', silent: Boolean(env.LOCAL_AI_TEAM_LOG_PREFIX),
    });
    // In development, each line names its service.
    if (child.stdout) createInterface({ input: child.stdout }).on('line', line => console.log('[' + role + '] ' + line));
    if (child.stderr) createInterface({ input: child.stderr }).on('line', line => console.error('[' + role + '] ' + line));
    if (http) api = child;
    else worker = child;
    let started = false;
    const launched = Date.now();
    child.on('message', message => {
      if (!message || typeof message !== 'object' || Array.isArray(message)) return;
      if (stopping) return;
      if ('type' in message && message.type === 'ready') {
        started = true;
        logEvent('service.ready', { role, pid: child.pid, durationMs: Date.now() - launched });
        if (http && !worker) launch('worker');
        if (!http) ready = true;
        if (ready) send(api, { type: 'online' });
        if (http && ready && lastStatus) send(api, lastStatus);
      } else if (!http && 'type' in message && message.type === 'status') {
        lastStatus = message;
        send(api, message);
      } else if (http && !ready) {
        if (worker?.connected) send(worker, message);
        else if ('id' in message) send(api, { id: message.id, error: 'Worker indisponible.' });
      } else send(http ? worker : api, message);
    });
    child.on('error', error => console.error(role, error.message));
    child.once('exit', (code, signal) => {
      if (stopping) return;
      logEvent('service.exit', { role, pid: child.pid, result: started ? 'restarting' : 'stopped', code: code === null ? undefined : String(code), signal: signal || undefined, durationMs: Date.now() - launched });
      if (!started) return stop(1);
      if (!http) {
        ready = false;
        lastStatus = undefined;
        send(api, { type: 'offline' });
      }
      setTimeout(() => launch(role), 400);
    });
  }
  process.once('SIGTERM', () => stop(0));
  process.once('SIGINT', () => stop(0));
  launch('api');
  return { get api() { return api; }, get worker() { return worker; }, stop };
}
