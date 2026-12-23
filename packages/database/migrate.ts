import { readFileSync } from 'node:fs';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import * as schema from './schema.js';

const migrations = ['001-initial', '002-worker'];
const source = (name: string) => readFileSync(new URL('./migrations/' + name + '.sql', import.meta.url), 'utf8');

// Positional INSERTs in the existing store require the same column order.
function checkSchema(db: import('node:sqlite').DatabaseSync) {
  const columns = db.prepare('SELECT name, type, pk FROM pragma_table_info(?) ORDER BY cid');
  const indexes = db.prepare('SELECT name FROM pragma_index_list(?)');
  for (const table of Object.values(schema)) {
    const config = getTableConfig(table);
    const actual = columns.all(config.name);
    const keys = config.primaryKeys[0]?.columns ?? config.columns.filter(c => c.primary);
    const names = new Set(indexes.all(config.name).map(row => row.name));
    if (actual.length !== config.columns.length || config.columns.some((column, i) =>
      actual[i].name !== column.name || String(actual[i].type).toLowerCase() !== column.getSQLType().toLowerCase() ||
      actual[i].pk !== keys.indexOf(column) + 1) || config.indexes.some(index => !names.has(index.config.name))) {
      throw new Error('Schéma SQLite incompatible pour ' + config.name);
    }
  }
}

export function migrateDatabase(db: import('node:sqlite').DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL)');
    const applied = db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all();
    if (applied.some((row, i) => row.version !== i + 1 || row.name !== migrations[i])) {
      throw new Error('Version de base SQLite inconnue. Vérifie la version du serveur.');
    }
    const record = db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)');
    for (let i = applied.length; i < migrations.length; i++) {
      db.exec(source(migrations[i]));
      record.run(i + 1, migrations[i]);
    }
    checkSchema(db);
    // FTS availability depends on the SQLite build, even after a successful upgrade.
    const hasFts = Boolean(db.prepare("SELECT 1 FROM pragma_module_list WHERE name = 'fts5'").get());
    if (hasFts) db.exec(source('fts5'));
    db.exec('COMMIT');
    return hasFts;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
