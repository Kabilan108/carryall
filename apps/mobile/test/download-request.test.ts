import { entryOf } from "@carryall/client/view/listing";
import { filePath } from "@carryall/contracts/routes";
import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
  alias,
  newAlias,
  put,
  request,
  sha256,
  startServer,
  temporaryFolder,
  TestPlatform,
} from "../../server/test/harness.ts";
import {
  canRetry,
  downloadRequest,
  Progress,
  Result,
} from "../src/download-request.ts";

it.effect(
  "downloads the selected archive even after its alias points at a new file",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const fileName = "a #1 + 你好.tar.zst";
      const contents = "version one";

      const first = yield* put(server, {
        target: newAlias("draft"),
        folder: true,
        contents,
        fileName,
        mediaType: "application/zstd",
      });

      const updated = yield* put(server, {
        target: alias("draft"),
        contents: "new contents",
      });

      const [version] = first.versions;
      const entry = entryOf(updated, version);
      const selected = downloadRequest(server.url, 42, "save", entry);

      assert.deepStrictEqual(selected, {
        id: 42,
        mode: "save",
        origin: server.url,
        path: filePath(sha256(contents), fileName),
        fileName,
        mediaType: "application/zstd",
        size: contents.length,
        sha256: sha256(contents),
      });
      assert.strictEqual(
        (yield* request(server, "GET", selected.path)).body,
        contents
      );
    }).pipe(Effect.provide(TestPlatform))
);

it.effect("requests unusual file names exactly as the server keeps them", () =>
  Effect.gen(function* test() {
    const server = yield* startServer(yield* temporaryFolder);

    for (const fileName of ["..\\a\\b.txt", "photo\u202Egpj.txt", "  "]) {
      const item = yield* put(server, { contents: fileName, fileName });
      const [version] = item.versions;
      const entry = entryOf(item, version);
      const selected = downloadRequest(server.url, 1, "share", entry);

      assert.strictEqual(selected.fileName, fileName);
      assert.strictEqual(selected.sha256, sha256(fileName));
      assert.strictEqual(
        selected.path,
        `/f/${sha256(fileName).slice(0, 16)}/${encodeURIComponent(fileName)}`
      );
      assert.strictEqual(
        (yield* request(server, "GET", selected.path)).body,
        fileName
      );
    }
  }).pipe(Effect.provide(TestPlatform))
);

it("accepts only known progress stages and native results", () => {
  const event = { id: 1, bytes: 0, stage: "download" };
  assert.isTrue(Schema.is(Progress)(event));
  assert.isFalse(Schema.is(Progress)({ ...event, bytes: -1 }));
  assert.isFalse(Schema.is(Progress)({ ...event, stage: "install" }));
  assert.isFalse(Schema.is(Result)("unknown"));
});

it("offers another attempt for permission, transfer, storage and verification failures", () => {
  assert.deepStrictEqual(Result.literals.filter(canRetry), [
    "permission",
    "mismatch",
    "full",
    "saveFailed",
    "failed",
  ]);
});
