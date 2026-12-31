import { filePath } from "@carryall/contracts/routes";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { TestClock } from "effect/testing";

import {
  TestPlatform,
  afterHours,
  alias,
  eventually,
  filesIn,
  put,
  request,
  settled,
  sha256,
  startServer,
  temporaryFolder,
} from "./harness.ts";
import type { TestServer } from "./harness.ts";

const listed = (server: TestServer) =>
  server.api.items
    .list({ query: {} })
    .pipe(Effect.map(({ items }) => items ?? []));

describe("cleanup", () => {
  it.effect("removes versions after 14 days and never kept items", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const target = alias("koma");
      yield* put(server, { contents: "old", target });
      yield* put(server, { contents: "shared" });
      const kept = yield* put(server, { contents: "shared", kept: true });
      yield* TestClock.adjust("7 days");
      yield* put(server, { contents: "new", target });
      yield* TestClock.adjust("167 hours");
      assert.strictEqual((yield* listed(server)).length, 3);

      const items = yield* afterHours(
        listed(server),
        ({ length }) => length === 2
      );

      const koma = items.find((item) => item.alias === "koma");

      assert.deepStrictEqual(
        koma?.versions.map(({ number }) => number),
        [2]
      );

      const gone = yield* request(
        server,
        "GET",
        filePath(sha256("old"), "note.txt")
      );

      assert.strictEqual(gone.status, 404);
      yield* TestClock.adjust("60 days");

      const left = yield* afterHours(
        listed(server),
        ({ length }) => length === 1
      );

      assert.strictEqual(left[0]?.id, kept.id);

      const shared = yield* request(
        server,
        "GET",
        filePath(sha256("shared"), "note.txt")
      );

      assert.strictEqual(shared.body, "shared");

      const blobs = yield* eventually(
        filesIn(`${folder}/blobs`),
        (names) => names.filter((name) => name.includes("/")).length === 1
      );

      assert.isTrue(blobs.some((name) => name.endsWith(sha256("shared"))));
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("gives un-kept items another 14 days", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* put(server, { contents: "a", kept: true });
      yield* settled(server, id);
      yield* TestClock.adjust("100 days");

      const update = (kept: boolean) =>
        server.api.items.update({ params: { id }, payload: { kept } });

      const released = yield* update(false);
      const again = yield* update(false);

      assert.strictEqual(
        released.versions[0].expiresAt,
        (100 + 14) * 24 * 60 * 60 * 1000
      );

      assert.deepStrictEqual(again, released);
      yield* TestClock.adjust("13 days");
      assert.strictEqual((yield* listed(server)).length, 1);
      assert.isNull((yield* update(true)).versions[0].expiresAt);
      yield* TestClock.adjust("30 days");
      assert.strictEqual((yield* listed(server)).length, 1);
      yield* update(false);
      yield* TestClock.adjust("14 days");
      yield* afterHours(listed(server), ({ length }) => length === 0);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("clears files a crash left behind when it starts", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* temporaryFolder;
      const orphan = `${folder}/blobs/ab/ab${"0".repeat(62)}`;
      yield* fs.makeDirectory(`${folder}/blobs/ab`, { recursive: true });
      yield* fs.makeDirectory(`${folder}/uploads`);
      yield* fs.writeFileString(orphan, "orphan");
      yield* fs.writeFileString(`${folder}/uploads/stray`, "stray");
      yield* startServer(folder);

      assert.isFalse(yield* fs.exists(orphan));
      assert.isFalse(yield* fs.exists(`${folder}/uploads/stray`));
    }).pipe(Effect.provide(TestPlatform))
  );
});
