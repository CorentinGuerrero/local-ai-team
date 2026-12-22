import { createAuth } from '../../packages/core/auth.js';
import { supervise } from './supervisor.js';

try {
  createAuth({ ...process.env });
  supervise();
} catch (error) {
  console.error('Local AI Team · ' + error.message);
  process.exitCode = 1;
}
