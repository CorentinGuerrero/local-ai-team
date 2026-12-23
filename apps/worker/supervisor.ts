import type { ChildProcess, Serializable } from 'node:child_process';
import { fork } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Outage } from '../api/outage.js';
import { logEvent } from '../../packages/core/log.js';

// Restarts are spaced out up to this delay, so a worker that cannot start does not loop.
const longestWait = 30_000;
// A worker that ran this long was healthy: its next stop starts a new count.
const healthyAfter = 60_000;

export function supervise(env = process.env) {
  let api: ChildProcess | undefined, worker: ChildProcess | undefined, stopping = false, ready = false;
  let lastStatus: Serializable | undefined;
  let outage: Outage | undefined, attempts = 0, everReady = false, relaunch: NodeJS.Timeout | undefined;
  const workerEnv = { ...env };
  delete workerEnv.LOCAL_AI_TEAM_PASSWORD;
  delete workerEnv.LOCAL_AI_TEAM_TOKEN;
  const send = (child: ChildProcess | undefined, data: Serializable) => {
    if (child?.connected) child.send(data, () => {});
  };
  function stop(code: number) {
    if (stopping) return;
    stopping = true;
    clearTimeout(relaunch);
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
    let crash: { detail?: string; code?: string } = {};
    const launched = Date.now();
    child.on('message', message => {
      if (!message || typeof message !== 'object' || Array.isArray(message)) return;
      if (stopping) return;
      if ('type' in message && message.type === 'ready') {
        started = true;
        logEvent('service.ready', { role, pid: child.pid, durationMs: Date.now() - launched });
        if (http && !worker) launch('worker');
        if (!http) {
          ready = everReady = true;
          outage = undefined;
        }
        if (ready) send(api, { type: 'online' });
        else if (http && outage) send(api, { type: 'offline', outage });
        if (http && ready && lastStatus) send(api, lastStatus);
      } else if (!http && 'type' in message && message.type === 'status') {
        lastStatus = message;
        send(api, message);
      } else if (!http && 'type' in message && message.type === 'crash') {
        crash = message as typeof crash;
      } else if (http && 'type' in message && message.type === 'restart') {
        attempts = 0;
        // A frozen worker ignores a normal stop. Its exit starts the next one.
        if (worker?.exitCode === null && !worker.signalCode) worker.kill('SIGKILL');
        else if (relaunch) {
          clearTimeout(relaunch);
          relaunch = undefined;
          launch('worker');
        }
      } else if (http && !ready) {
        if (worker?.connected) send(worker, message);
        else if ('id' in message) send(api, { id: message.id, error: 'Worker indisponible.' });
      } else send(http ? worker : api, message);
    });
    child.on('error', error => console.error(role, error.message));
    child.once('exit', (code, signal) => {
      if (stopping) return;
      // Before its first start, a failure is a setup problem: the service stops and says so. Later, the interface
      // stays up to explain the outage while the worker is tried again.
      const retry = started || (!http && everReady);
      logEvent('service.exit', { role, pid: child.pid, result: retry ? 'restarting' : 'stopped', code: code === null ? undefined : String(code), signal: signal || undefined, durationMs: Date.now() - launched });
      if (!retry) return stop(1);
      if (http) return void setTimeout(() => launch(role), 400);
      ready = false;
      lastStatus = undefined;
      if (started && Date.now() - launched > healthyAfter) attempts = 0;
      const wait = Math.min(400 * 2 ** attempts++, longestWait);
      outage = { since: outage?.since ?? Date.now(), attempts, nextAt: Date.now() + wait, detail: crash.detail, code: crash.code, signal: signal || undefined, exit: code ?? undefined };
      send(api, { type: 'offline', outage });
      relaunch = setTimeout(() => {
        relaunch = undefined;
        launch(role);
      }, wait);
    });
  }
  process.once('SIGTERM', () => stop(0));
  process.once('SIGINT', () => stop(0));
  launch('api');
  return { get api() { return api; }, get worker() { return worker; }, stop };
}
