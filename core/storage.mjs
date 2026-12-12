import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const initialCollections = ['projects', 'repos', 'agents', 'schedules', 'runs', 'inbox', 'tasks'];
const collections = [...initialCollections, 'journal', 'lessons', 'usage', 'posts'];

// Preserve existing positions on appends and prepends, including journal entries.
function positionsFor(previous) {
  const positions = previous.map(row => row?.position);
  let anchor = -1;
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index];
    if (position === undefined) continue;
    if (anchor >= 0 && position - positions[anchor] < index - anchor) return positions.map((_, offset) => offset);
    for (let offset = anchor + 1; offset < index; offset++) positions[offset] = position - index + offset;
    anchor = index;
  }
  const last = positions[anchor] ?? -1;
  for (let offset = anchor + 1; offset < positions.length; offset++) positions[offset] = last + offset - anchor;
  return positions;
}

export function openStateStore(directory) {
  const currentPath = join(directory, 'local-ai-team.sqlite');
  const oldPath = join(directory, 'atelier.sqlite');
  const path = !existsSync(currentPath) && existsSync(oldPath) ? oldPath : currentPath;
  const legacyPath = join(directory, 'atelier.json');
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  db.exec(`
    CREATE TABLE IF NOT EXISTS state_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS state_entities (
      collection TEXT NOT NULL, id TEXT NOT NULL, project TEXT, date TEXT, status TEXT,
      position INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (collection, id)
    );
    CREATE INDEX IF NOT EXISTS state_entities_project_date ON state_entities (collection, project, date DESC);
    CREATE INDEX IF NOT EXISTS state_entities_position ON state_entities (collection, position);
    CREATE TABLE IF NOT EXISTS memory_embeddings (
      project TEXT NOT NULL, kind TEXT NOT NULL, hash TEXT NOT NULL, model TEXT NOT NULL,
      vector TEXT NOT NULL, PRIMARY KEY (project, kind, hash, model)
    );
    CREATE TABLE IF NOT EXISTS usage_daily (
      project TEXT NOT NULL, day TEXT NOT NULL, mission TEXT NOT NULL, agent TEXT NOT NULL, engine TEXT NOT NULL,
      model TEXT NOT NULL, date TEXT NOT NULL, calls INTEGER NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL,
      cached INTEGER NOT NULL, usd REAL, PRIMARY KEY (project, day, mission, agent, engine, model)
    );
    CREATE TABLE IF NOT EXISTS journal_archive (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT, date TEXT, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS journal_archive_project_date ON journal_archive (project, date DESC);
  `);
  const hasFts = Boolean(db.prepare("SELECT 1 FROM pragma_module_list WHERE name = 'fts5'").get());
  if (hasFts) db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_search USING fts5(
      project UNINDEXED, kind UNINDEXED, repo UNINDEXED, position UNINDEXED, text,
      tokenize = 'unicode61 remove_diacritics 2'
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS journal_archive_search USING fts5(
      id UNINDEXED, project UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2'
    );
  `);
  const addUsage = db.prepare(`INSERT INTO usage_daily VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    ON CONFLICT(project, day, mission, agent, engine, model) DO UPDATE SET calls = calls + 1, input = input + excluded.input,
      output = output + excluded.output, cached = cached + excluded.cached,
      usd = CASE WHEN usd IS NULL AND excluded.usd IS NULL THEN NULL ELSE COALESCE(usd, 0) + COALESCE(excluded.usd, 0) END`);
  // Statistics ignore the day of past calls: summing the days keeps the rows read by the interface few.
  const readUsage = db.prepare(`SELECT project, mission, agent, engine, model, MIN(date) AS date, SUM(calls) AS calls,
    SUM(input) AS input, SUM(output) AS output, SUM(cached) AS cached, SUM(usd) AS usd
    FROM usage_daily GROUP BY project, mission, agent, engine, model ORDER BY MIN(rowid)`);
  // Read again only after the history changes, not on every refresh of the interface.
  let history = null;
  const addArchived = db.prepare('INSERT OR REPLACE INTO journal_archive VALUES (?, ?, ?, ?, ?)');
  const indexArchived = hasFts && db.prepare('INSERT INTO journal_archive_search VALUES (?, ?, ?)');
  // Lesson notices are never sent to agents.
  const matchArchived = hasFts && db.prepare(`SELECT a.data FROM journal_archive_search s JOIN journal_archive a ON a.id = s.id
    WHERE journal_archive_search MATCH ? AND s.project = ? AND COALESCE(a.kind, '') != 'lesson' ORDER BY bm25(journal_archive_search), a.date DESC LIMIT 80`);
  const readArchived = db.prepare("SELECT data FROM journal_archive WHERE project = ? AND COALESCE(kind, '') != 'lesson' ORDER BY date DESC");
  const removeHistory = [
    db.prepare('DELETE FROM usage_daily WHERE project = ?'),
    db.prepare('DELETE FROM journal_archive WHERE project = ?'),
    ...(hasFts ? [db.prepare('DELETE FROM journal_archive_search WHERE project = ?')] : []),
  ];

  function writeHistory({ usage = [], journal = [], removed = [] }) {
    for (const entry of usage) {
      addUsage.run(entry.project ?? '', new Date(entry.date).toLocaleDateString('sv'), entry.mission ?? '', entry.agent ?? '',
        entry.engine ?? '', entry.model ?? '', entry.date, entry.input || 0, entry.output || 0, entry.cached || 0, entry.usd ?? null);
    }
    // Oldest first, so that insertion order follows time.
    for (const entry of [...journal].reverse()) {
      addArchived.run(entry.id, entry.project ?? '', entry.kind ?? null, entry.date ?? null, JSON.stringify(entry));
      if (hasFts) indexArchived.run(entry.id, entry.project ?? '', [entry.title, entry.detail].filter(Boolean).join(' '));
    }
    for (const project of removed) for (const statement of removeHistory) statement.run(project);
  }

  function searchArchive(project, query) {
    if (!query) return [];
    if (hasFts) return matchArchived.all(query, project).map(row => JSON.parse(String(row.data)));
    const words = [...query.matchAll(/"([^"]+)"/g)].map(match => match[1]);
    return readArchived.all(project).map(row => JSON.parse(String(row.data))).filter(entry => {
      const text = [entry.title, entry.detail].join(' ').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
      return words.some(word => text.includes(word));
    }).slice(0, 80);
  }

  const readMetadata = db.prepare('SELECT key, value FROM state_metadata');
  const writeMetadata = db.prepare('INSERT INTO state_metadata VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const deleteMetadata = db.prepare('DELETE FROM state_metadata WHERE key = ?');
  const readEntities = db.prepare('SELECT collection, id, position, data FROM state_entities ORDER BY collection, position');
  const writeEntity = db.prepare(`INSERT INTO state_entities VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(collection, id) DO UPDATE SET project = excluded.project, date = excluded.date,
      status = excluded.status, position = excluded.position, data = excluded.data`);
  const moveEntity = db.prepare('UPDATE state_entities SET position = ? WHERE collection = ? AND id = ?');
  const deleteEntity = db.prepare('DELETE FROM state_entities WHERE collection = ? AND id = ?');
  const clearMemory = hasFts && db.prepare('DELETE FROM memory_search WHERE project = ?');
  const indexMemory = hasFts && db.prepare('INSERT INTO memory_search VALUES (?, ?, ?, ?, ?)');
  const matchMemory = hasFts && db.prepare(`SELECT kind, position, text FROM memory_search
    WHERE memory_search MATCH ? AND project = ? AND kind = ? AND (repo = '' OR repo IN (SELECT value FROM json_each(?)))
    ORDER BY bm25(memory_search), position LIMIT 80`);
  const readEmbedding = db.prepare('SELECT vector FROM memory_embeddings WHERE project = ? AND kind = ? AND hash = ? AND model = ?');
  const writeEmbedding = db.prepare('INSERT OR REPLACE INTO memory_embeddings VALUES (?, ?, ?, ?, ?)');
  const deleteEmbeddings = db.prepare('DELETE FROM memory_embeddings WHERE project = ?');

  function transaction(update) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = update();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  // Last rows written by this process, so a save compares against memory instead of rereading
  // every entity. The cache only advances once its transaction commits.
  let cached = null;
  // With `immutable`, the caller never modifies a saved object in place: an entity or value that is
  // the same object as last time is unchanged and is not serialized again.
  function save(state, { migrate = false, immutable = false, archive = /** @type {{ usage?: any[], journal?: any[], removed?: any[] }} */ ({}) } = {}) {
    const written = transaction(() => {
      const metadata = cached ? new Map(cached.metadata) : new Map(readMetadata.all().map(({ key, value }) => [key, value]));
      const previous = cached ? new Map(cached.rows) : new Map(readEntities.all().map(row => [JSON.stringify([row.collection, row.id]), row]));
      const writtenMetadata = new Map();
      const writtenRefs = new Map();
      const nextRows = new Map();
      const activeCollections = collections.filter(key => Object.hasOwn(state, key));
      const nextMetadata = { ...Object.fromEntries(Object.entries(state).filter(([key]) => !collections.includes(key))), collections: activeCollections };
      for (const [key, value] of Object.entries(nextMetadata)) {
        const same = immutable && key !== 'collections' && metadata.has(key) && cached?.refs.get(key) === value;
        const encoded = same ? metadata.get(key) : JSON.stringify(value);
        writtenRefs.set(key, value);
        if (encoded !== metadata.get(key)) writeMetadata.run(key, encoded);
        metadata.delete(key);
        writtenMetadata.set(key, encoded);
      }
      for (const key of metadata.keys()) deleteMetadata.run(key);
      for (const collection of activeCollections) {
        const keys = state[collection].map(item => JSON.stringify([collection, item.id]));
        const rows = keys.map(key => previous.get(key));
        const positions = positionsFor(rows);
        for (const [index, item] of state[collection].entries()) {
          const key = keys[index];
          const old = rows[index];
          const position = positions[index];
          const data = immutable && old?.ref === item ? old.data : JSON.stringify(item);
          if (old?.data !== data) writeEntity.run(collection, item.id, item.project ?? null, item.date ?? null, item.status ?? null, position, data);
          else if (old.position !== position) moveEntity.run(position, collection, item.id);
          previous.delete(key);
          nextRows.set(key, { collection, id: item.id, position, data, ref: item });
        }
      }
      for (const { collection, id } of previous.values()) deleteEntity.run(collection, id);
      writeHistory(archive);
      if (migrate) db.exec('DROP TABLE state');
      return { metadata: writtenMetadata, refs: writtenRefs, rows: nextRows };
    });
    cached = written;
    if (archive.usage?.length || archive.removed?.length) history = null;
  }

  function load() {
    const metadata = Object.fromEntries(readMetadata.all().map(({ key, value }) => [String(key), JSON.parse(String(value))]));
    if (metadata.collections) {
      const { collections: keys, ...state } = metadata;
      for (const key of keys) state[key] = [];
      for (const { collection, data } of readEntities.all()) state[String(collection)].push(JSON.parse(String(data)));
      return state;
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'state'").get()) {
      const saved = db.prepare('SELECT data FROM state WHERE id = 1').get();
      if (saved) {
        const state = JSON.parse(String(saved.data));
        save(state, { migrate: true });
        return state;
      }
    }
    if (!existsSync(legacyPath)) return Object.fromEntries(initialCollections.map(key => [key, []]));
    const legacy = JSON.parse(readFileSync(legacyPath, 'utf8'));
    for (const key of initialCollections.filter(key => key !== 'tasks')) {
      if (!Array.isArray(legacy[key])) throw new Error('Données historiques invalides : ' + key + '.');
    }
    if (legacy.tasks !== undefined && !Array.isArray(legacy.tasks)) throw new Error('Données historiques invalides : tasks.');
    const examples = new Set(legacy.projects.filter(project => project.sample).map(project => project.id));
    const migrated = { ...legacy, projects: legacy.projects.filter(project => !project.sample) };
    for (const key of initialCollections.slice(1)) {
      migrated[key] = (legacy[key] || []).filter(item => !examples.has(item.project));
    }
    return migrated;
  }

  function replaceMemory(project, documents) {
    if (!hasFts) return;
    transaction(() => {
      clearMemory.run(project);
      for (const { kind, repo, position, text } of documents) indexMemory.run(project, kind, repo || '', position, text);
    });
  }

  return {
    load, save, replaceMemory, searchArchive,
    // Past days, shaped like usage entries with a number of calls.
    usageHistory: () => history ||= readUsage.all(),
    searchMemory: hasFts ? (project, repos, kind, query) => matchMemory.all(query, project, kind, JSON.stringify(repos)) : null,
    readEmbedding: (project, kind, hash, model) => readEmbedding.get(project, kind, hash, model)?.vector,
    saveEmbeddings: (project, model, entries) => transaction(() => {
      for (const { kind, hash, vector } of entries) writeEmbedding.run(project, kind, hash, model, JSON.stringify(vector));
    }),
    clearEmbeddings: project => deleteEmbeddings.run(project),
    close: () => db.close(),
  };
}
