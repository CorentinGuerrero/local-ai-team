// Socket-free transport for the restart tests. The child, jobs and SQLite are real.
import { app, startJobs } from './api.mjs';

startJobs();
process.on('message', async request => {
  const { statusCode, body } = await app.inject(request);
  process.send({ statusCode, body });
});
