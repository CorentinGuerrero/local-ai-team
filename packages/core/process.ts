import { spawn } from 'node:child_process';

/**
 * A timeout that only counts the time the machine is awake. After a sleep, a tick arrives late and is counted once.
 */
export function awakeTimeout(action: () => void, delay: number, clock = Date.now, step = Math.min(1000, Math.max(10, delay / 20))): () => void {
  let spent = 0;
  let last = clock();
  const timer = setInterval(() => {
    const now = clock();
    const elapsed = now - last;
    last = now;
    spent += elapsed > step * 5 || elapsed < 0 ? step : elapsed;
    if (spent < delay) return;
    clearInterval(timer);
    action();
  }, step);
  return () => clearInterval(timer);
}

let working = 0;
let awake: import('node:child_process').ChildProcess | null = null;
/**
 * Keeps a Mac from going to idle sleep while agents work: a sleeping machine stops their calls until they time out.
 * It cannot stop a closed lid, or a Mac already asleep with its display off, from suspending the machine.
 */
export async function keepAwake<T>(action: () => Promise<T>, platform = process.platform): Promise<T> {
  working++;
  if (!awake && platform === 'darwin' && process.env.LOCAL_AI_TEAM_KEEP_AWAKE !== 'off') {
    const child = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    awake = child;
  }
  try {
    return await action();
  } finally {
    if (--working === 0) {
      awake?.kill();
      awake = null;
    }
  }
}

/**
 * Runs a program without a shell and resolves with its standard output.
 */
export function command(file: string, args: string[], { input, timeout = 30_000, maxBytes = 2_500_000, env = {}, includeOutputOnError = false, cwd, processGroup = false }: import('./types.js').CommandOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd, detached: processGroup,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let bytes = 0;
    let errors = '';
    let failure: string | undefined;
    const stop = () => {
      if (!processGroup || !child.pid) return child.kill('SIGKILL');
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) child.kill('SIGKILL');
      }
    };
    const cancelTimeout = awakeTimeout(() => {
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
    child.on('error', (error: NodeJS.ErrnoException) => { failure = error.code === 'ENOENT' ? file + ' est introuvable.' : error.message; });
    child.on('close', code => {
      cancelTimeout();
      if (failure || code !== 0) reject(Object.assign(new Error(failure || [includeOutputOnError && output.trim().slice(-14000), errors.trim()].filter(Boolean).join('\n') || file + ' a terminé avec le code ' + code + '.'), { exitCode: code }));
      else resolve(output);
    });
    child.stdin.end(input);
  });
}
