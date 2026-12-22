CREATE TABLE worker_owner (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  owner TEXT NOT NULL, pid INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE job_claims (
  collection TEXT NOT NULL, id TEXT NOT NULL, owner TEXT NOT NULL,
  attempt INTEGER NOT NULL, expires INTEGER NOT NULL,
  PRIMARY KEY (collection, id)
);
