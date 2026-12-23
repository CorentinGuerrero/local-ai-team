// Access control. The local mode (default) listens on the loopback interface without a password.
// The server mode (LOCAL_AI_TEAM_MODE=server) requires one: browsers open a session cookie, other
// clients send LOCAL_AI_TEAM_TOKEN as a bearer token. Sessions and failures live in memory only.
import type { IncomingHttpHeaders } from 'node:http';
import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

const localHosts = ['127.0.0.1', 'localhost', '::1'];
const cookieName = 'local_ai_team_session';
const sessionLifetime = 7 * 24 * 3600_000;
const attemptWindow = 15 * 60_000;
const maxFailures = 5;
const maxSessions = 100;
interface AuthRequest {
  headers: IncomingHttpHeaders;
  socket?: { remoteAddress?: string; encrypted?: boolean };
}

const digest = (value: string) => createHash('sha256').update(value).digest();

const derive = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) =>
  scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key)));

/**
 * Reads the access configuration and removes the secrets from env, so that child processes
 * (agent CLIs, tests, git) never inherit them.
 */
export type Auth = ReturnType<typeof createAuth>;
export function createAuth(env = process.env, { clock = Date.now } = {}) {
  const mode = env.LOCAL_AI_TEAM_MODE || 'local';
  const password = env.LOCAL_AI_TEAM_PASSWORD || '';
  delete env.LOCAL_AI_TEAM_PASSWORD;
  if (!['local', 'server'].includes(mode)) throw new Error('LOCAL_AI_TEAM_MODE accepte « local » ou « server ».');
  const serverMode = mode === 'server';
  const requestedHost = env.LOCAL_AI_TEAM_HOST || '';
  if (!serverMode && requestedHost && !localHosts.includes(requestedHost)) {
    throw new Error('LOCAL_AI_TEAM_HOST=' + requestedHost + ' exposerait le service sans authentification. Définis LOCAL_AI_TEAM_MODE=server et LOCAL_AI_TEAM_PASSWORD.');
  }

  let salt: Buffer | undefined;
  let passwordHash: Buffer | undefined;
  let tokenHash: Buffer | undefined;
  let publicUrl = '';
  if (serverMode) {
    if ([...password].length < 12) throw new Error('Le mode serveur exige LOCAL_AI_TEAM_PASSWORD, avec 12 caractères au moins.');
    salt = randomBytes(16);
    passwordHash = scryptSync(password, salt, 64);
    const token = env.LOCAL_AI_TEAM_TOKEN || '';
    delete env.LOCAL_AI_TEAM_TOKEN;
    if (token && !/^[\x21-\x7e]{32,}$/.test(token)) throw new Error('LOCAL_AI_TEAM_TOKEN doit compter 32 caractères au moins, sans espace ni accent.');
    if (token) tokenHash = digest(token);
    publicUrl = (env.LOCAL_AI_TEAM_PUBLIC_URL || '').replace(/\/+$/, '');
    if (publicUrl && !/^https?:\/\/[^\s]+$/.test(publicUrl)) throw new Error('LOCAL_AI_TEAM_PUBLIC_URL doit être une adresse http(s).');
  }

  const sessions = new Map<string, number>();
  const failures = new Map<string, { time: number }[]>();
  const address = (req: AuthRequest) => req.socket?.remoteAddress || '';

  // Counts the attempt before it is checked, so that parallel requests cannot exceed the limit.
  function reserve(req: AuthRequest) {
    const time = clock();
    for (const [key, list] of failures) {
      while (list.length && list[0].time <= time - attemptWindow) list.shift();
      if (!list.length) failures.delete(key);
    }
    const key = address(req);
    const list = failures.get(key) || [];
    if (list.length >= maxFailures) return { retryAfter: Math.max(1, Math.ceil((list[0].time + attemptWindow - time) / 1000)) };
    const attempt = { time };
    list.push(attempt);
    failures.set(key, list);
    // A successful attempt does not count as a failure.
    return { succeed() {
      const index = list.indexOf(attempt);
      if (index >= 0) list.splice(index, 1);
      if (!list.length && failures.get(key) === list) failures.delete(key);
    } };
  }

  function sessionKey(req: AuthRequest) {
    const pair = String(req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
    return pair ? digest(pair.slice(cookieName.length + 1)).toString('hex') : '';
  }
  const alive = (key: string) => {
    const expires = sessions.get(key);
    if (expires !== undefined && expires > clock()) return true;
    sessions.delete(key);
    return false;
  };
  function cookie(req: AuthRequest, value: string, maxAge: number) {
    const https =  req.socket?.encrypted ||
      String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
    return cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + (https ? '; Secure' : '');
  }

  return {
    serverMode,
    host: serverMode ? requestedHost || '0.0.0.0' : '127.0.0.1',
    publicUrl,

    /** Checks a request. valid() tells a long-lived stream whether its access still holds. */
    check(req: AuthRequest) {
      if (!serverMode) return { ok: true, key: '', valid: () => true };
      const header = req.headers.authorization;
      if (header?.startsWith('Bearer ')) {
        const attempt = reserve(req);
        if (attempt.retryAfter !== undefined) return { ok: false, retryAfter: attempt.retryAfter };
        if (!tokenHash || !timingSafeEqual(digest(header.slice(7)), tokenHash)) return { ok: false };
        attempt.succeed();
        return { ok: true, key: '', valid: () => true };
      }
      const key = sessionKey(req);
      return key && alive(key) ? { ok: true, key, valid: () => alive(key) } : { ok: false };
    },

    async login(req: AuthRequest, candidate: unknown) {
      const attempt = reserve(req);
      if (attempt.retryAfter !== undefined) return { ok: false, retryAfter: attempt.retryAfter };
      if (!salt || !passwordHash || typeof candidate !== 'string' || !timingSafeEqual(await derive(candidate, salt), passwordHash)) return { ok: false };
      attempt.succeed();
      for (const key of sessions.keys()) alive(key);
      while (sessions.size >= maxSessions) {
        const oldest = sessions.keys().next();
        if (oldest.done) break;
        sessions.delete(oldest.value);
      }
      const id = randomBytes(32).toString('base64url');
      sessions.set(digest(id).toString('hex'), clock() + sessionLifetime);
      return { ok: true, cookie: cookie(req, id, sessionLifetime / 1000) };
    },

    logout(req: AuthRequest) {
      const key = sessionKey(req);
      sessions.delete(key);
      return { key, cookie: cookie(req, '', 0) };
    },
  };
}
