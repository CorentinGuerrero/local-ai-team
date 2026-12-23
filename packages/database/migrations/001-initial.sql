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
