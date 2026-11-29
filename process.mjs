import { spawn } from 'node:child_process';

/**
 * Runs a program without a shell and resolves with its standard output.
 * @param {string} file
 * @param {string[]} args
 * @param {import('./types.mjs').CommandOptions} [options]
 * @returns {Promise<string>}
 */
export function command(file, args, { input, timeout = 30_000, maxBytes = 2_500_000, env = {}, includeOutputOnError = false, cwd, processGroup = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd, detached: processGroup,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let bytes = 0;
    let errors = '';
    let failure;
    const stop = () => {
      if (!processGroup || !child.pid) return child.kill('SIGKILL');
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      failure = 'Délai dépassé pour ' + file + '.';
      stop();
    }, timeout);
    child.stdout.setEncoding('utf8').on('data', part => {
      if (failure) return;
      output += part;
      bytes += Buffer.byteLength(part);
      if (bytes > maxBytes) {
        failure = 'Sortie trop volumineuse pour ' + file + '.';
        stop();
      }
    });
    child.stderr.setEncoding('utf8').on('data', part => { errors = (errors + part).slice(-1500); });
    child.stdin.on('error', () => {});
    child.on('error', (/** @type {NodeJS.ErrnoException} */ error) => { failure = error.code === 'ENOENT' ? file + ' est introuvable.' : error.message; });
    child.on('close', code => {
      clearTimeout(timer);
      if (failure || code !== 0) reject(new Error(failure || [includeOutputOnError && output.trim().slice(-14000), errors.trim()].filter(Boolean).join('\n') || file + ' a terminé avec le code ' + code + '.'));
      else resolve(output);
    });
    child.stdin.end(input);
  });
}
