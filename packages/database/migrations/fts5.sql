CREATE VIRTUAL TABLE IF NOT EXISTS memory_search USING fts5(
  project UNINDEXED, kind UNINDEXED, repo UNINDEXED, position UNINDEXED, text,
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE IF NOT EXISTS journal_archive_search USING fts5(
  id UNINDEXED, project UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2'
);
