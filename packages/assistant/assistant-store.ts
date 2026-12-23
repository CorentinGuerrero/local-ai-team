// Local storage of the personal assistant: connected accounts (tokens encrypted), messages already seen,
// marks set by the person, and the light contact graph. Mail bodies are never stored: they are read
// from the provider when an agent needs them.
import type { CalendarEvent } from '../capabilities/capabilities.js';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Row of the local database, whose columns are declared below. */
type Row = Record<string, any>;
/** Message read from the provider, reduced to what the store records. */
type SeenMessage = Pick<import('./google.js').MailMessage, 'id' | 'threadId' | 'from' | 'to' | 'cc' | 'subject' | 'date' | 'snippet' | 'names'>;

// Providers that host personal addresses: their domain says nothing about an organization.
const personalDomains = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.fr', 'live.com', 'live.fr', 'yahoo.com',
  'yahoo.fr', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'orange.fr', 'free.fr', 'sfr.fr', 'laposte.net', 'wanadoo.fr', 'gmx.com', 'gmx.fr']);

/** Same mailbox, same entity: case, and for Gmail the dots and +tags, do not make a new person. */
export function normalizeAddress(address: string) {
  const email = String(address || '').trim().toLowerCase();
  const [local, domain] = email.split('@');
  if (!local || !domain) return '';
  if (domain === 'gmail.com' || domain === 'googlemail.com') return local.split('+')[0].replace(/\./g, '') + '@gmail.com';
  return local.split('+')[0] + '@' + domain;
}
export const organizationOf = (email: string) => {
  const domain = email.split('@')[1] || '';
  return domain && !personalDomains.has(domain) ? domain : '';
};

function keyFor(directory: string, env: NodeJS.ProcessEnv) {
  if (env.LOCAL_AI_TEAM_SECRET_KEY) {
    const key = Buffer.from(env.LOCAL_AI_TEAM_SECRET_KEY, 'base64');
    if (key.length !== 32) throw new Error('LOCAL_AI_TEAM_SECRET_KEY doit contenir 32 octets encodés en base64.');
    return key;
  }
  const path = join(directory, 'assistant.key');
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('base64'), { mode: 0o600 });
  chmodSync(path, 0o600);
  return Buffer.from(readFileSync(path, 'utf8').trim(), 'base64');
}

export function openAssistantStore(directory: string, env = process.env) {
  const path = join(directory, 'assistant.sqlite');
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  const key = keyFor(directory, env);
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, email TEXT NOT NULL, scopes TEXT NOT NULL,
      token TEXT NOT NULL, connected TEXT NOT NULL, error TEXT);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, account TEXT NOT NULL, thread TEXT NOT NULL, sender TEXT, recipients TEXT NOT NULL,
      subject TEXT, date TEXT, snippet TEXT, label TEXT, waiting_since TEXT, waiting_until TEXT, replied TEXT, confidential INTEGER NOT NULL DEFAULT 0, seen TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS messages_date ON messages (date DESC);
    CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread);
    CREATE TABLE IF NOT EXISTS entities (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT, data TEXT NOT NULL DEFAULT '{}', updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS links (source TEXT NOT NULL, relation TEXT NOT NULL, target TEXT NOT NULL, date TEXT NOT NULL, origin TEXT NOT NULL,
      PRIMARY KEY (source, relation, target));
    CREATE INDEX IF NOT EXISTS links_target ON links (target, date DESC);
    CREATE INDEX IF NOT EXISTS links_source ON links (source, date DESC);
  `);
  const seal = (text: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64');
  };
  const open = (value: string) => {
    const raw = Buffer.from(value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  };

  const run: (sql: string, ...params: any[]) => any = (sql, ...params) => db.prepare(sql).run(...params);

  const all: (sql: string, ...params: any[]) => Row[] = (sql, ...params) => db.prepare(sql).all(...params);

  const get: (sql: string, ...params: any[]) => Row | undefined = (sql, ...params) => db.prepare(sql).get(...params);
  const messageRow = (row: Row) => ({ id: row.id, account: row.account, threadId: row.thread, from: row.sender, to: JSON.parse(row.recipients),
    subject: row.subject, date: row.date, snippet: row.snippet, label: row.label, waitingSince: row.waiting_since, waitingUntil: row.waiting_until,
    replied: row.replied, confidential: Boolean(row.confidential) });

  function entity(id: string, kind: string, name: string, date: string, data?: object) {
    run(`INSERT INTO entities (id, kind, name, data, updated) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, ''), name),
        data = CASE WHEN ? IS NULL THEN data ELSE excluded.data END, updated = MAX(updated, excluded.updated)`,
    id, kind, name || '', JSON.stringify(data ?? {}), date, data === undefined ? null : 1);
    return id;
  }
  function link(source: string, relation: string, target: string, date: string, origin: string) {
    run(`INSERT INTO links VALUES (?, ?, ?, ?, ?) ON CONFLICT(source, relation, target) DO UPDATE SET date = MAX(date, excluded.date)`,
      source, relation, target, date, origin);
  }

  return {
    seal, open,
    setting: (name: string) => get('SELECT value FROM settings WHERE key = ?', name)?.value,
    setSetting(name: string, value: unknown) {
      if (value == null) run('DELETE FROM settings WHERE key = ?', name);
      else run('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', name, value);
    },
    accounts: () => all('SELECT id, provider, email, scopes, connected, error FROM accounts ORDER BY connected')
      .map(row => ({ ...row as { id: string; provider: string; email: string; connected: string; error: string | null }, scopes: row.scopes.split(' ') as string[] })),
    account: (id: string) => get('SELECT * FROM accounts WHERE id = ?', id),
    saveAccount({ id, provider, email, scopes, token, connected }: { id: string; provider: string; email: string; scopes: string[]; token: string; connected: string }) {
      run(`INSERT INTO accounts VALUES (?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO UPDATE SET email = excluded.email, scopes = excluded.scopes,
        token = excluded.token, connected = excluded.connected, error = NULL`, id, provider, email, scopes.join(' '), seal(token), connected);
    },
    accountError: (id: string, error: string | null) => run('UPDATE accounts SET error = ? WHERE id = ?', error, id),
    removeAccount(id: string) {
      run('DELETE FROM accounts WHERE id = ?', id);
      run('DELETE FROM messages WHERE account = ?', id);
    },

    /** Records a message seen through the provider, and the structured links it carries. */
    ingestMessage(account: string, message: SeenMessage, me: string, date: string) {
      run(`INSERT INTO messages (id, account, thread, sender, recipients, subject, date, snippet, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET subject = excluded.subject, snippet = excluded.snippet, recipients = excluded.recipients`,
      message.id, account, message.threadId, message.from, JSON.stringify(message.to.concat(message.cc || [])), message.subject, message.date,
      (message.snippet || '').slice(0, 300), date);
      const thread = entity('thread:' + message.threadId, 'thread', message.subject, message.date);
      for (const [address, relation] of [[message.from, 'sent'], ...message.to.concat(message.cc || []).map(address => [address, 'received'])]) {
        const email = normalizeAddress(address);
        if (!email) continue;
        const person = entity('person:' + email, 'person', message.names?.[address] || '', message.date, email === me ? { me: true } : undefined);
        link(person, relation, thread, message.date, 'mail');
        const organization = organizationOf(email);
        if (organization) link(person, 'member', entity('organization:' + organization, 'organization', organization, message.date), message.date, 'mail');
      }
    },
    ingestEvent(event: CalendarEvent, date: string) {
      const id = entity('event:' + event.id, 'event', event.title, event.start || date);
      for (const address of event.attendees) {
        const email = normalizeAddress(address);
        if (email) link(entity('person:' + email, 'person', '', event.start || date), 'attends', id, event.start || date, 'calendar');
      }
    },
    entity: (id: string) => {
      const row = get('SELECT * FROM entities WHERE id = ?', id);
      return row && { id: row.id, kind: row.kind, name: row.name, data: JSON.parse(row.data) };
    },
    ensureEntity: entity,
    link,
    hasLink: (source: string, relation: string, target: string) => Boolean(get('SELECT 1 FROM links WHERE source = ? AND relation = ? AND target = ?', source, relation, target)),
    /** Entities linked to one entity, both directions, most recent first. */
    neighbors(id: string, { limit = 20, since = '' } = {}) {
      return all(`SELECT l.relation, l.date, l.origin, l.source = ? AS outgoing, e.id, e.kind, e.name FROM links l
        JOIN entities e ON e.id = CASE WHEN l.source = ? THEN l.target ELSE l.source END
        WHERE (l.source = ? OR l.target = ?) AND l.date >= ? ORDER BY l.date DESC LIMIT ?`, id, id, id, id, since, Math.min(Math.max(1, limit), 200))
        .map(row => ({ id: row.id, kind: row.kind, name: row.name, relation: row.relation, direction: (row.outgoing ? 'out' : 'in') as 'in' | 'out', date: row.date, origin: row.origin }));
    },

    message(id: string) {
      const row = get('SELECT * FROM messages WHERE id = ?', id);
      return row && messageRow(row);
    },
    threadMessages: (thread: string) => all('SELECT * FROM messages WHERE thread = ? ORDER BY date', thread).map(messageRow),
    recentMessages: (limit = 50) => all('SELECT * FROM messages ORDER BY date DESC LIMIT ?', limit).map(messageRow),
    waitingMessages: () => all('SELECT * FROM messages WHERE waiting_until IS NOT NULL ORDER BY waiting_until').map(messageRow),
    setLabel: (id: string, label: string) => run('UPDATE messages SET label = ? WHERE id = ?', label, id),
    setWaiting(id: string, since: string, until: string) { run('UPDATE messages SET waiting_since = ?, waiting_until = ?, replied = NULL WHERE id = ?', since, until, id); },
    setReplied(id: string, date: string | null) { run('UPDATE messages SET waiting_since = NULL, waiting_until = NULL, replied = ? WHERE id = ?', date, id); },
    setConfidential(thread: string, value: unknown) { run('UPDATE messages SET confidential = ? WHERE thread = ?', value ? 1 : 0, thread); },
    confidentialThread: (thread: string) => Boolean(get('SELECT 1 FROM messages WHERE thread = ? AND confidential = 1', thread)),
    close: () => db.close(),
  };
}
