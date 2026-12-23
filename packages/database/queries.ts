import { and, eq, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/sqlite-core';
import { embeddings, entities, metadata } from './schema.js';

// Compile once. The existing node:sqlite connection owns transactions and binds all values.

export function prepareReads(db: import('node:sqlite').DatabaseSync) {
  const builder = new QueryBuilder();
  const { collection, id, position, data } = entities;
  const readEntities = builder.select({ collection, id, position, data }).from(entities)
    .orderBy(collection, position).toSQL();
  const readEmbedding = builder.select({ vector: embeddings.vector }).from(embeddings).where(and(
    eq(embeddings.project, sql.placeholder('project')), eq(embeddings.kind, sql.placeholder('kind')),
    eq(embeddings.hash, sql.placeholder('hash')), eq(embeddings.model, sql.placeholder('model')),
  )).toSQL();
  return {
    readMetadata: db.prepare(builder.select().from(metadata).toSQL().sql),
    readEntities: db.prepare(readEntities.sql),
    readEmbedding: db.prepare(readEmbedding.sql),
  };
}
