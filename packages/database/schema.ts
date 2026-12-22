import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { desc } from 'drizzle-orm';

export const metadata = sqliteTable('state_metadata', {
  key: text().primaryKey(), value: text().notNull(),
});

export const entities = sqliteTable('state_entities', {
  collection: text().notNull(), id: text().notNull(), project: text(), date: text(), status: text(),
  position: integer().notNull(), data: text().notNull(),
}, t => [
  primaryKey({ columns: [t.collection, t.id] }),
  index('state_entities_project_date').on(t.collection, t.project, desc(t.date)),
  index('state_entities_position').on(t.collection, t.position),
]);

export const embeddings = sqliteTable('memory_embeddings', {
  project: text().notNull(), kind: text().notNull(), hash: text().notNull(), model: text().notNull(),
  vector: text().notNull(),
}, t => [primaryKey({ columns: [t.project, t.kind, t.hash, t.model] })]);

export const daily = sqliteTable('usage_daily', {
  project: text().notNull(), day: text().notNull(), mission: text().notNull(), agent: text().notNull(),
  engine: text().notNull(), model: text().notNull(), date: text().notNull(), calls: integer().notNull(),
  input: integer().notNull(), output: integer().notNull(), cached: integer().notNull(), usd: real(),
}, t => [primaryKey({ columns: [t.project, t.day, t.mission, t.agent, t.engine, t.model] })]);

export const archive = sqliteTable('journal_archive', {
  id: text().primaryKey(), project: text().notNull(), kind: text(), date: text(), data: text().notNull(),
}, t => [index('journal_archive_project_date').on(t.project, desc(t.date))]);

export const workerOwner = sqliteTable('worker_owner', {
  singleton: integer().primaryKey(), owner: text().notNull(), pid: integer().notNull(), expires: integer().notNull(),
});

export const jobClaims = sqliteTable('job_claims', {
  collection: text().notNull(), id: text().notNull(), owner: text().notNull(),
  attempt: integer().notNull(), expires: integer().notNull(),
}, t => [primaryKey({ columns: [t.collection, t.id] })]);
