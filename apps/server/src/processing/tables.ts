import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export const addStepClaims = Effect.gen(function* addStepClaims() {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE steps ADD COLUMN claim TEXT`;
});

export const addLengths = Effect.gen(function* addLengths() {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE blobs ADD COLUMN seconds INTEGER`;
});

export const createProcessingTables = Effect.gen(
  function* createProcessingTables() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`CREATE TABLE blobs (
      sha256 TEXT PRIMARY KEY,
      pageCount INTEGER
    )`;

    yield* sql`INSERT INTO blobs (sha256)
      SELECT sha256 FROM versions GROUP BY sha256 ORDER BY min(createdAt)`;

    yield* sql`CREATE TRIGGER versionAdded AFTER INSERT ON versions BEGIN
      INSERT OR IGNORE INTO blobs (sha256) VALUES (new.sha256);
    END`;

    yield* sql`CREATE TRIGGER versionRemoved AFTER DELETE ON versions
      WHEN NOT EXISTS (SELECT 1 FROM versions WHERE sha256 = old.sha256) BEGIN
      DELETE FROM blobs WHERE sha256 = old.sha256;
    END`;

    yield* sql`CREATE TABLE steps (
      sha256 TEXT NOT NULL REFERENCES blobs (sha256) ON DELETE CASCADE,
      name TEXT NOT NULL,
      state TEXT NOT NULL,
      attempts INTEGER NOT NULL,
      PRIMARY KEY (sha256, name)
    )`;

    yield* sql`CREATE INDEX waitingSteps ON steps (name) WHERE state = 'waiting'`;

    yield* sql`CREATE TABLE passages (
      id INTEGER PRIMARY KEY,
      sha256 TEXT NOT NULL REFERENCES blobs (sha256) ON DELETE CASCADE,
      source TEXT NOT NULL,
      page INTEGER,
      text TEXT NOT NULL,
      boxes BLOB
    )`;

    yield* sql`CREATE INDEX passagesBySha256 ON passages (sha256)`;

    yield* sql`CREATE VIRTUAL TABLE passageWords USING fts5 (
      text, content = '', contentless_delete = 1,
      tokenize = 'unicode61 remove_diacritics 0'
    )`;

    yield* sql`CREATE TRIGGER passageRemoved AFTER DELETE ON passages BEGIN
      DELETE FROM passageWords WHERE rowid = old.id;
    END`;
  }
);
