// Worker thread of the QuickJS sandbox (see sandbox.mjs). The agent's script runs in QuickJS compiled to
// WebAssembly: it has no network, file, process, module or timer, only the API functions handed to it.
// Messages to the service are JSON strings, like the lines of the container backend: { call, path, args }
// for an API call and { done, result | error, logs } at the end. Answers come back as { id, result | error }.
import { parentPort, workerData } from 'node:worker_threads';
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } from 'quickjs-emscripten-core';

/** @type {{ code: string, methods: string[], memoryMb: number, timeoutMs: number }} */
const { code, methods, memoryMb, timeoutMs } = workerData;
const send = (/** @type {string} */ line) => parentPort?.postMessage(line);

// Evaluated inside QuickJS: builds the api object and returns the function that settles the API calls.
const prelude = String.raw`(function (code, methods, call, done) {
  'use strict';
  const pending = new Map();
  const logs = [];
  let next = 0;
  const finish = message => {
    let line;
    try { line = JSON.stringify(Object.assign(message, { done: true, logs })); }
    catch (error) { line = JSON.stringify({ done: true, error: 'Résultat non sérialisable : ' + error.message, logs: [] }); }
    done(line);
  };
  const api = {};
  for (const path of JSON.parse(methods)) {
    const [module, name] = path.split('.');
    (api[module] ||= Object.create(null))[name] = (...args) => new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      call(JSON.stringify({ call: id, path, args }));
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
  catch (error) { finish({ error: 'Erreur de syntaxe : ' + error.message }); return () => {}; }
  script(facade, sandboxConsole).then(result => finish({ result: result === undefined ? null : result }),
    error => finish({ error: String(error && error.message || error).slice(0, 1000) }));
  return (id, failed, error, result) => {
    const waiting = pending.get(id);
    if (!waiting) return;
    pending.delete(id);
    if (failed) waiting.reject(new Error(error)); else waiting.resolve(JSON.parse(result));
  };
})`;

const QuickJS = await newQuickJSWASMModuleFromVariant(import('@jitl/quickjs-wasmfile-release-sync'));
const runtime = QuickJS.newRuntime();
runtime.setMemoryLimit(memoryMb * 1024 * 1024);
runtime.setMaxStackSize(1024 * 1024);
// Stops a script that computes past its time; the service also ends the worker at the same deadline.
runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs));
const vm = runtime.newContext();
let finished = false;

// An error QuickJS could not hand to the script itself (memory, interruption) ends the run.
const fail = (/** @type {unknown} */ error) => {
  if (finished) return;
  finished = true;
  const message = String(error && typeof error === 'object' && 'message' in error ? error.message : error);
  send(JSON.stringify({ done: true, error: message.slice(0, 1000), logs: [] }));
};
const settle = (/** @type {any} */ result) => {
  if (result.error) {
    const error = vm.dump(result.error);
    result.error.dispose();
    fail(error);
  } else result.value?.dispose();
};
const runJobs = () => {
  const jobs = runtime.executePendingJobs(-1);
  if (jobs.error) settle(jobs);
};

const callFunction = vm.newFunction('call', line => { send(vm.getString(line)); });
const doneFunction = vm.newFunction('done', line => {
  if (finished) return;
  finished = true;
  send(vm.getString(line));
});
const preludeResult = vm.evalCode(prelude, 'sandbox.js');
if ('error' in preludeResult) settle(preludeResult);
else {
  const started = vm.callFunction(preludeResult.value, vm.undefined, vm.newString(code), vm.newString(JSON.stringify(methods)), callFunction, doneFunction);
  preludeResult.value.dispose();
  if ('error' in started) settle(started);
  else {
    const answer = started.value;
    runJobs();
    parentPort?.on('message', (/** @type {{ id: number, result?: unknown, error?: string }} */ message) => {
      if (finished) return;
      const args = [vm.newNumber(message.id), 'error' in message ? vm.true : vm.false, vm.newString(message.error ?? ''), vm.newString(JSON.stringify(message.result ?? null))];
      const result = vm.callFunction(answer, vm.undefined, ...args);
      for (const handle of args) if (handle.alive && handle !== vm.true && handle !== vm.false) handle.dispose();
      settle(result);
      if (!finished) runJobs();
    });
  }
}
