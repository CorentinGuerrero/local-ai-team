import { errorMessage } from '../../packages/core/errors.js';
import { createAuth } from '../../packages/core/auth.js';
import { supervise } from './supervisor.js';

try {
  createAuth({ ...process.env });
  supervise();
} catch (error) {
  console.error('Local AI Team · ' + errorMessage(error));
  process.exitCode = 1;
}
