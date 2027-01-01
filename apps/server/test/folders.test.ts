import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  TestPlatform,
  alias,
  bytes,
  createUpload,
  inDatabase,
  put,
  request,
  sendContent,
  startServer,
  temporaryFolder,
} from "./harness.ts";

const archive = { contents: "packed", fileName: "site.tar.zst" };

describe("folders", () => {
  it.effect("are marked on the version, not guessed from the name", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = alias("site");
      yield* put(server, { ...archive, target });
      const folder = yield* put(server, { ...archive, folder: true, target });
      const again = yield* put(server, { ...archive, folder: true, target });

      assert.deepStrictEqual(
        folder.versions.map((version) => version.folder),
        [true, false]
      );

      assert.deepStrictEqual(again, folder);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("download as the archive", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* put(server, { ...archive, folder: true });

      const { body, headers } = yield* request(
        server,
        "GET",
        `/i/${id}/latest`
      );

      assert.strictEqual(body, "packed");
      assert.include(headers["content-disposition"], "site.tar.zst");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("leave everything from before the upgrade an ordinary file", () =>
    Effect.gen(function* test() {
      const data = yield* temporaryFolder;

      const before = yield* Effect.gen(function* olderServer() {
        const server = yield* startServer(data);

        return {
          item: yield* put(server, { ...archive, kept: true }),
          upload: yield* createUpload(server, archive),
        };
      }).pipe(Effect.scoped);

      yield* inDatabase(data, (database) => {
        for (const statement of [
          "ALTER TABLE versions DROP COLUMN folder",
          "ALTER TABLE uploads DROP COLUMN folder",
          "ALTER TABLE uploads DROP COLUMN result",
          "ALTER TABLE blobs DROP COLUMN seconds",
          "DELETE FROM effect_sql_migrations WHERE migration_id >= 4",
        ]) {
          database.run(statement);
        }
      });

      const server = yield* startServer(data);
      const { id, versions } = before.item;
      const item = yield* server.api.items.get({ params: { id } });
      const { body } = yield* request(server, "GET", `/i/${id}/latest`);
      const unfinished = { id: before.upload.id };
      yield* sendContent(server, unfinished.id, 0, bytes(archive.contents));

      const finished = yield* server.api.uploads.finish({
        params: unfinished,
        payload: { sha256: null },
      });

      assert.strictEqual(item.versions[0].sha256, versions[0].sha256);
      assert.isFalse(item.versions[0].folder);
      assert.strictEqual(body, "packed");
      assert.isFalse(finished.item.versions[0].folder);
    }).pipe(Effect.provide(TestPlatform))
  );
});
