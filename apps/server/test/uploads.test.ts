import { ItemId } from "@carryall/contracts/domain";
import type { UploadId } from "@carryall/contracts/domain";
import { filePath } from "@carryall/contracts/routes";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Target } from "../src/items.ts";
import {
  TestPlatform,
  afterHours,
  alias,
  bytes,
  createUpload,
  eventually,
  filesIn,
  inDatabase,
  newAlias,
  newItem,
  openRequest,
  put,
  request,
  sendContent,
  sha256,
  startServer,
  temporaryFolder,
  untilTouched,
} from "./harness.ts";

describe("uploads", () => {
  it.effect("continue after a dropped connection", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const contents = "0123456789".repeat(1000);
      const { id } = yield* createUpload(server, { contents });
      yield* TestClock.adjust("1 second");

      const socket = yield* openRequest(
        server,
        id,
        0,
        10_000,
        new Uint8Array()
      );

      yield* untilTouched(folder, id);
      yield* TestClock.adjust("1 hour");
      socket.write(contents.slice(0, 4000));
      yield* untilTouched(folder, id);
      socket.terminate();

      const { offset } = yield* eventually(
        server.api.uploads.get({ params: { id } }),
        (upload) => upload.offset > 0
      );

      assert.strictEqual(offset, 4000);

      yield* sendContent(server, id, offset, bytes(contents.slice(offset)));

      const { item } = yield* server.api.uploads.finish({
        params: { id },
        payload: { sha256: sha256(contents) },
      });

      assert.strictEqual(item.versions[0].size, 10_000);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("continue after a restart, even one that cuts them off", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const firstRun = yield* Scope.make();

      const first = yield* startServer(folder).pipe(
        Effect.provideService(Scope.Scope, firstRun)
      );

      const contents = "restart me";
      const { id } = yield* createUpload(first, { contents });
      yield* sendContent(first, id, 0, bytes("rest"));
      yield* TestClock.adjust("1 second");
      yield* openRequest(first, id, 4, 6, bytes("art"));
      yield* untilTouched(folder, id);

      const closing = yield* Scope.close(firstRun, Exit.void).pipe(
        Effect.forkChild
      );

      yield* eventually(
        TestClock.adjust("1 second").pipe(
          Effect.andThen(Effect.sync(() => closing.pollUnsafe()))
        ),
        (exit) => exit !== undefined
      );

      const second = yield* startServer(folder);
      const { offset } = yield* second.api.uploads.get({ params: { id } });
      assert.isAtLeast(offset, 4);
      yield* sendContent(second, id, offset, bytes(contents.slice(offset)));

      const { item } = yield* second.api.uploads.finish({
        params: { id },
        payload: { sha256: sha256(contents) },
      });

      const file = yield* request(
        second,
        "GET",
        filePath(item.versions[0].sha256, "x")
      );

      assert.strictEqual(file.body, contents);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("let a new writer replace a stalled one", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const { id } = yield* createUpload(server, { contents: "abcdef" });
      yield* TestClock.adjust("1 second");
      const stalled = yield* openRequest(server, id, 0, 6, new Uint8Array());
      yield* untilTouched(folder, id);
      yield* TestClock.adjust("1 hour");
      stalled.write("abc");
      yield* untilTouched(folder, id);

      const early = yield* sendContent(server, id, 0, bytes("abcdef"));
      assert.strictEqual(early.status, 409);
      assert.include(early.body, '"offset":3');

      const resumed = yield* sendContent(server, id, 3, bytes("def"));
      assert.strictEqual(resumed.status, 200);
      stalled.terminate();

      yield* server.api.uploads.finish({
        params: { id },
        payload: { sha256: sha256("abcdef") },
      });
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("let the last of several stalled writers through", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* createUpload(server, { contents: "abcdef" });

      const stalled = yield* Effect.all(
        Array.from({ length: 5 }, () =>
          openRequest(server, id, 0, 6, new Uint8Array())
        ),
        { concurrency: "unbounded" }
      );

      yield* eventually(
        sendContent(server, id, 0, bytes("abcdef")),
        ({ status }) => status === 200
      );

      for (const socket of stalled) {
        socket.terminate();
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("stay intact when many writers send at once", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const contents = "x1y2z3".repeat(50_000);
      const { id } = yield* createUpload(server, { contents });

      const statuses = yield* Effect.all(
        Array.from({ length: 8 }, () =>
          sendContent(server, id, 0, bytes(contents)).pipe(
            Effect.map(({ status }) => status)
          )
        ),
        { concurrency: "unbounded" }
      );

      assert.isTrue(statuses.every((status) => [200, 409].includes(status)));

      const { offset } = yield* server.api.uploads.get({ params: { id } });
      yield* sendContent(server, id, offset, bytes(contents.slice(offset)));

      yield* server.api.uploads.finish({
        params: { id },
        payload: { sha256: sha256(contents) },
      });
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("refuse the wrong offset and too many bytes", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* createUpload(server, { contents: "12345" });

      const wrong = yield* sendContent(server, id, 2, bytes("345"));
      assert.strictEqual(wrong.status, 409);

      const long = yield* sendContent(server, id, 0, bytes("123456"));
      assert.strictEqual(long.status, 403);

      const undeclared = yield* Effect.promise(() =>
        Bun.$`printf 123456 | curl -s -o /dev/null -w "%{http_code}" -X PATCH -H "x-carryall: 1" -H "Transfer-Encoding: chunked" --data-binary @- ${server.url}/api/uploads/${id}/content?offset=0`.text()
      );

      assert.strictEqual(undeclared, "403");

      const upload = yield* server.api.uploads.get({ params: { id } });
      assert.strictEqual(upload.offset, 0);

      const early = yield* server.api.uploads
        .finish({ params: { id }, payload: { sha256: null } })
        .pipe(Effect.flip);

      assert.strictEqual(early._tag, "UploadIncomplete");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("hash only the bytes they kept after refusing too many", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* createUpload(server, { contents: "12345" });

      const status = yield* Effect.promise(() =>
        Bun.$`(printf abc; sleep 0.2; printf def) | curl -s -o /dev/null -w "%{http_code}" -X PATCH -H "x-carryall: 1" -T - ${server.url}/api/uploads/${id}/content?offset=0`.text()
      );

      assert.strictEqual(status, "403");
      yield* sendContent(server, id, 0, bytes("12345"));

      const { version } = yield* server.api.uploads.finish({
        params: { id },
        payload: { sha256: null },
      });

      assert.strictEqual(version.sha256, sha256("12345"));
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("leave nothing behind when the hash is wrong", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const { id } = yield* createUpload(server, { contents: "abc" });
      yield* sendContent(server, id, 0, bytes("abc"));

      const failure = yield* server.api.uploads
        .finish({ params: { id }, payload: { sha256: sha256("other") } })
        .pipe(Effect.flip);

      assert.strictEqual(failure._tag, "HashMismatch");
      assert.deepStrictEqual(yield* filesIn(`${folder}/uploads`), []);
      assert.deepStrictEqual(yield* filesIn(`${folder}/blobs`), []);

      const { items } = yield* server.api.items.list({ query: {} });
      assert.deepStrictEqual(items, []);

      const gone = yield* server.api.uploads
        .get({ params: { id } })
        .pipe(Effect.flip);

      assert.strictEqual(gone._tag, "NotFound");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("finish twice with the same item", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* createUpload(server, { contents: "" });

      const finish = server.api.uploads.finish({
        params: { id },
        payload: { sha256: null },
      });

      const [first, second] = yield* Effect.all([finish, finish], {
        concurrency: 2,
      });

      for (const again of [second, yield* finish]) {
        assert.strictEqual(again.item.id, first.item.id);
        assert.strictEqual(again.version.number, 1);
        assert.strictEqual(again.outcome, "created");
      }

      const { items } = yield* server.api.items.list({ query: {} });
      assert.strictEqual(items?.length, 1);
      assert.strictEqual(items?.[0]?.versions.length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("answer the same after later changes to the item", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = newAlias("koma");
      const { id } = yield* createUpload(server, { contents: "one", target });
      yield* sendContent(server, id, 0, bytes("one"));

      const finish = server.api.uploads.finish({
        params: { id },
        payload: { sha256: null },
      });

      const first = yield* finish;
      yield* put(server, { contents: "two", target: alias("koma") });
      const again = yield* finish;
      const { offset } = yield* server.api.uploads.get({ params: { id } });

      assert.strictEqual(again.item.id, first.item.id);
      assert.strictEqual(again.item.versions.length, 2);
      assert.strictEqual(again.version.number, 1);
      assert.strictEqual(again.outcome, "created");
      assert.strictEqual(offset, 3);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("never clash with themselves while they finish", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      for (const name of ["one", "two", "three", "four", "five", "six"]) {
        const { id } = yield* createUpload(server, {
          contents: "",
          target: newAlias(name),
        });

        const checks = Array.from({ length: 20 }, () =>
          server.api.uploads.get({ params: { id } })
        );

        const finish = server.api.uploads.finish({
          params: { id },
          payload: { sha256: null },
        });

        yield* Effect.all([finish, ...checks, finish], {
          concurrency: "unbounded",
        });
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("stop when the drive is nearly full", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder, {
        CARRYALL_MIN_FREE_BYTES: "9000000000000000",
      });

      const failure = yield* createUpload(server, { contents: "a" }).pipe(
        Effect.flip
      );

      assert.strictEqual(failure._tag, "DriveFull");
      const status = yield* server.api.system.status();
      assert.isFalse(status.acceptingUploads);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("count space promised to unfinished uploads", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { freeBytes } = yield* server.api.system.status();

      const reserve = server.api.uploads.create({
        payload: {
          addedBy: "you",
          fileName: "big.bin",
          kept: false,
          kind: "file",
          mediaType: "",
          size: Math.floor(freeBytes * 0.6),
          target: newItem,
        },
      });

      yield* reserve;
      const failure = yield* reserve.pipe(Effect.flip);
      assert.strictEqual(failure._tag, "DriveFull");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("disappear after 24 untouched hours", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const { id } = yield* createUpload(server, { contents: "abc" });
      yield* TestClock.adjust("23 hours");
      yield* sendContent(server, id, 0, bytes("a"));
      yield* TestClock.adjust("23 hours");
      yield* server.api.uploads.get({ params: { id } });

      const files = yield* afterHours(
        filesIn(`${folder}/uploads`),
        (names) => names.length === 0
      );

      assert.deepStrictEqual(files, []);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect.each([
    { before: null, contents: "abc" },
    { before: null, contents: "" },
    { before: "abc", contents: "abc" },
  ])(
    "survive a crash before their item is recorded %#",
    ({ before, contents }) =>
      Effect.gen(function* test() {
        const folder = yield* temporaryFolder;
        const firstRun = yield* Scope.make();

        const first = yield* startServer(folder).pipe(
          Effect.provideService(Scope.Scope, firstRun)
        );

        if (before !== null) {
          yield* put(first, { contents: before });
        }

        const { id } = yield* createUpload(first, { contents });
        yield* sendContent(first, id, 0, bytes(contents));

        yield* inDatabase(folder, (database) =>
          database.run(`CREATE TRIGGER crash BEFORE INSERT ON versions
            BEGIN SELECT RAISE(ABORT, 'crash'); END`)
        );

        yield* first.api.uploads
          .finish({ params: { id }, payload: { sha256: null } })
          .pipe(Effect.flip);

        yield* Scope.close(firstRun, Exit.void);
        yield* inDatabase(folder, (database) =>
          database.run("DROP TRIGGER crash")
        );

        const second = yield* startServer(folder);
        const { offset } = yield* second.api.uploads.get({ params: { id } });
        assert.strictEqual(offset, contents.length);

        const { item } = yield* second.api.uploads.finish({
          params: { id },
          payload: { sha256: sha256(contents) },
        });

        const path = filePath(item.versions[0].sha256, "note.txt");
        assert.strictEqual(
          (yield* request(second, "GET", path)).body,
          contents
        );
        assert.deepStrictEqual(yield* filesIn(`${folder}/uploads`), []);
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("keep the item when a crash leaves the upload file behind", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* temporaryFolder;
      const firstRun = yield* Scope.make();

      const first = yield* startServer(folder).pipe(
        Effect.provideService(Scope.Scope, firstRun)
      );

      const { id } = yield* createUpload(first, { contents: "abc" });
      yield* sendContent(first, id, 0, bytes("abc"));
      yield* fs.link(`${folder}/uploads/${id}`, `${folder}/left`);

      const { item } = yield* first.api.uploads.finish({
        params: { id },
        payload: { sha256: null },
      });

      yield* Scope.close(firstRun, Exit.void);
      yield* fs.rename(`${folder}/left`, `${folder}/uploads/${id}`);

      const second = yield* startServer(folder);
      assert.deepStrictEqual(yield* filesIn(`${folder}/uploads`), []);

      const again = yield* second.api.uploads.finish({
        params: { id },
        payload: { sha256: null },
      });

      assert.strictEqual(again.item.id, item.id);
      assert.strictEqual(again.item.versions.length, 1);
      const path = filePath(item.versions[0].sha256, "note.txt");
      assert.strictEqual((yield* request(second, "GET", path)).body, "abc");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("outlive cleanup while they receive data, for days if needed", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);

      const untilCleaned = (id: UploadId) =>
        afterHours(
          server.api.uploads.get({ params: { id } }).pipe(Effect.exit),
          Exit.isFailure
        );

      const { id } = yield* createUpload(server, { contents: "abc" });
      const abandoned = yield* createUpload(server, { contents: "x" });
      yield* TestClock.adjust("23 hours");
      const socket = yield* openRequest(server, id, 0, 3, new Uint8Array());
      yield* untilTouched(folder, id);
      yield* untilCleaned(abandoned.id);

      const second = yield* createUpload(server, { contents: "x" });
      yield* TestClock.adjust("20 hours");
      socket.write("a");
      yield* untilTouched(folder, id);
      yield* TestClock.adjust("20 hours");
      yield* untilCleaned(second.id);
      socket.write("bc");

      const { offset } = yield* eventually(
        server.api.uploads.get({ params: { id } }),
        (upload) => upload.offset > 0
      );

      assert.strictEqual(offset, 3);
      socket.end();
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("can be finished again after cleanup has run", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* createUpload(server, { contents: "abc" });
      const abandoned = yield* createUpload(server, { contents: "x" });
      yield* sendContent(server, id, 0, bytes("abc"));
      yield* TestClock.adjust("23 hours");

      const finish = server.api.uploads.finish({
        params: { id },
        payload: { sha256: null },
      });

      const { item } = yield* finish;

      yield* afterHours(
        server.api.uploads
          .get({ params: { id: abandoned.id } })
          .pipe(Effect.exit),
        Exit.isFailure
      );

      const again = yield* finish;
      assert.strictEqual(again.item.id, item.id);
      assert.strictEqual(again.item.versions.length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("turn acceptingUploads off once all space is promised", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const { id } = yield* createUpload(server, { contents: "abc" });
      assert.isTrue((yield* server.api.system.status()).acceptingUploads);

      yield* inDatabase(folder, (database) =>
        database.run("UPDATE uploads SET size = ? WHERE id = ?", [
          Number.MAX_SAFE_INTEGER,
          id,
        ])
      );

      assert.isFalse((yield* server.api.system.status()).acceptingUploads);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("refuse names and targets that can't be used", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      for (const fileName of [
        "../up",
        "a/b",
        "..",
        "",
        "a\nb",
        "é".repeat(128),
      ]) {
        const failure = yield* createUpload(server, {
          contents: "a",
          fileName,
        }).pipe(Effect.flip);

        assert.strictEqual(failure._tag, "Refused", fileName);
      }

      for (const target of [alias("api"), newAlias("api")]) {
        const reserved = yield* createUpload(server, {
          contents: "a",
          target,
        }).pipe(Effect.flip);

        assert.strictEqual(reserved._tag, "Refused");
      }

      const missing = yield* createUpload(server, {
        contents: "a",
        target: Target.cases.Item.make({ id: ItemId.make("../../etc") }),
      }).pipe(Effect.flip);

      assert.strictEqual(missing._tag, "NotFound");
      yield* put(server, { contents: "fine", fileName: "..hidden name.txt" });
    }).pipe(Effect.provide(TestPlatform))
  );
});
