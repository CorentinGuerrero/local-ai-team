import './crash.js';
import { errorMessage } from '../../packages/core/errors.js';
import { withLog } from '../../packages/core/log.js';
import { apiRuntime as runtime, store, startJobs } from './runtime.js';

const operations = new Map();
for (const name of ['projects', 'missions', 'task', 'memory'] as const) operations.set(name, runtime.reads[name]);
for (const name of ['snapshot', 'dispatch', 'exportMemory', 'videoProject', 'workerStatus'] as const) operations.set(name, runtime[name]);
for (const name of ['contextFor', 'findPatch', 'completeGoogle'] as const) operations.set(name, (query: string) => runtime[name](new URLSearchParams(query)));
const stop = startJobs();
const report = () => {
  store.leases!.heartbeat();
  process.send!({ type: 'status', ...runtime.workerStatus() });
};
setInterval(report, 5000).unref();
process.on('message', async ({ id, operation, args }) => {
  try {
    const fn = operations.get(operation);
    if (!fn) throw new Error('Opération inconnue.');
    const value = await withLog({ request: id }, () => fn(...args));
    if (process.connected) process.send!({ id, value });
  } catch (error) {
    if (process.connected) process.send!({ id, error: errorMessage(error) });
  }
});
function shutdown() {
  stop();
  store.close();
  process.exit(0);
}
process.once('disconnect', shutdown);
process.once('SIGTERM', shutdown);
process.send!({ type: 'ready' });
report();
