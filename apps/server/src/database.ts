import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-bun";
import { Effect, FileSystem, Layer, Path } from "effect";
import { SqlClient } from "effect/sql";

import {
  addLengths,
  addStepClaims,
  createProcessingTables,
} from "./processing/tables.ts";
import { Settings } from "./settings.ts";

const createTables = Effect.gen(function* createTables() {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`CREATE TABLE items (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    alias TEXT UNIQUE,
    url TEXT,
    kept INTEGER NOT NULL,
    nextNumber INTEGER NOT NULL,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
  )`;

  yield* sql`CREATE TABLE versions (
    itemId TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL,
    fileName TEXT NOT NULL,
    mediaType TEXT NOT NULL,
    device TEXT NOT NULL,
    addedBy TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    expiresAt INTEGER,
    PRIMARY KEY (itemId, number)
  )`;

  yield* sql`CREATE INDEX versionsBySha256 ON versions (sha256)`;

  yield* sql`CREATE TABLE uploads (
    id TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    fileName TEXT NOT NULL,
    mediaType TEXT NOT NULL,
    kind TEXT NOT NULL,
    target TEXT NOT NULL,
    device TEXT NOT NULL,
    addedBy TEXT NOT NULL,
    kept INTEGER NOT NULL,
    touchedAt INTEGER NOT NULL,
    itemId TEXT
  )`;

  yield* sql`CREATE TABLE revision (value INTEGER NOT NULL)`;
  yield* sql`INSERT INTO revision (value) VALUES (0)`;
});

const addFolders = Effect.gen(function* addFolders() {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE versions ADD COLUMN folder INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE uploads ADD COLUMN folder INTEGER NOT NULL DEFAULT 0`;
});

const addUploadResults = Effect.gen(function* addUploadResults() {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE uploads ADD COLUMN result TEXT`;
});

const client = Layer.unwrap(
  Effect.gen(function* openDatabase() {
    const { data } = yield* Settings;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    yield* fs.makeDirectory(data, { recursive: true });

    return SqliteClient.layer({
      filename: path.join(data, "carryall.db"),
      foreignKeys: true,
    });
  })
);

export const Database = SqliteMigrator.layer({
  loader: SqliteMigrator.fromRecord({
    "0001_create_tables": createTables,
    "0002_create_processing_tables": createProcessingTables,
    "0003_add_step_claims": addStepClaims,
    "0004_add_folders": addFolders,
    "0005_add_upload_results": addUploadResults,
    "0006_add_lengths": addLengths,
  }),
}).pipe(Layer.provideMerge(client));
