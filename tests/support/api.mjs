// In-process fixture for HTTP injection, deterministic clocks and benchmarks.
// Production always starts the two supervised children.
import { apiRuntime } from '../../dist/apps/worker/runtime.js';
export { tick, scheduleSlot, pollAutomation, capabilitiesFor, startJobs, store } from '../../dist/apps/worker/runtime.js';
const { createApi } = await import(new URL('../../dist/apps/api/src/main.js', import.meta.url).href);
export const app = await createApi(apiRuntime);
