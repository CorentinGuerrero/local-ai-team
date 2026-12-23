import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Backup and restore use the same operation. Always create a new, private directory.
export function snapshotDatabase(source: string, directory: string) {
  const db = new DatabaseSync(source, { readOnly: true });
  const target = join(directory, 'local-ai-team.sqlite');
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('state_metadata','state')").get()) {
      throw new Error('Base Local AI Team introuvable.');
    }
    mkdirSync(directory, { mode: 0o700 });
    try {
      db.prepare('VACUUM INTO ?').run(target);
      chmodSync(target, 0o600);
      const copy = new DatabaseSync(target, { readOnly: true });
      try {
        if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
          throw new Error('Copie SQLite invalide.');
        }
      } finally {
        copy.close();
      }
    } catch (error) {
      rmSync(target, { force: true });
      throw error;
    }
  } finally {
    db.close();
  }
  return target;
}
