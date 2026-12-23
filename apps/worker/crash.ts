// Imported first, so that an error raised while the other modules load is reported too.
import { errorMessage } from '../../packages/core/errors.js';

process.on('uncaughtExceptionMonitor', error => {
  const code = (error as NodeJS.ErrnoException)?.code;
  process.send?.({ type: 'crash', detail: errorMessage(error).slice(0, 300), ...(typeof code === 'string' ? { code } : {}) });
});
