import { Carryall } from "@carryall/client/api";
import { chunkBytes, TransferFailed, upload } from "@carryall/client/uploader";
import { UploadId, UploadTarget } from "@carryall/contracts/domain";
import { writeHeader } from "@carryall/contracts/routes";
import { BunHttpClient } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { Effect, FileSystem, Option } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { Line } from "./support.ts";
import { Bench, Described, hashOf, write } from "./support.ts";

const megabyte = 1_000_000;

const largeFile = (seed: number) => {
  const bytes = Buffer.alloc(100 * megabyte);

  for (let at = 0; at < bytes.length; at += 4096) {
    bytes.writeUInt32LE(at + seed, at);
  }

  return bytes;
};

const killDuring = Effect.fnUntraced(function* killDuring(
  line: Line,
  args: readonly string[],
  after: number
) {
  const { start } = yield* Bench;
  line.stallAfter = after;
  const child = yield* start(args, line);

  yield* Effect.sleep("20 millis").pipe(
    Effect.repeat({ until: () => line.forwarded > after })
  );

  yield* child.kill({ killSignal: "SIGKILL" });
  line.stallAfter = Number.POSITIVE_INFINITY;
  line.forwarded = 0;
});

const savedId = Effect.gen(function* savedId() {
  const fs = yield* FileSystem.FileSystem;
  const { state } = yield* Bench;
  const [name = ""] = yield* fs.readDirectory(state);

  return UploadId.make(yield* fs.readFileString(`${state}/${name}`));
});

const finishUnseen = Effect.fnUntraced(function* finishUnseen(
  bytes: Uint8Array
) {
  const client = yield* HttpClient.HttpClient;
  const { url } = yield* Bench;

  return yield* upload({
    onProgress: () => {},
    onStarted: () => Effect.void,
    payload: {
      addedBy: "you",
      fileName: "unseen",
      kept: false,
      kind: "file",
      mediaType: "application/octet-stream",
      size: bytes.length,
      target: UploadTarget.members[0].make({}),
    },
    resume: yield* savedId,
    send: ({ end, path, start }) =>
      HttpClientRequest.patch(`${url}${path}`).pipe(
        HttpClientRequest.setHeader(writeHeader, "1"),
        HttpClientRequest.bodyUint8Array(bytes.subarray(start, end)),
        client.execute,
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.asVoid,
        Effect.mapError((cause) => new TransferFailed({ cause }))
      ),
    sha256: Effect.succeed(null),
  }).pipe(Effect.provide(Carryall.layer(url)));
}, Effect.provide(BunHttpClient.layer));

layer(Bench.layer, { excludeTestServices: true })("carry put again", (it) => {
  it.effect("continues after being killed", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const bench = yield* Bench;
      const line = yield* bench.line;
      const sha256 = yield* write("large.bin", largeFile(1));
      yield* killDuring(line, ["put", "large.bin"], 70 * megabyte);

      const stored = yield* fs
        .stat(`${bench.data}/uploads/${yield* savedId}`)
        .pipe(
          Effect.map(({ size }) => Number(size)),
          Effect.delay("20 millis"),
          Effect.repeat({ until: (size) => size > chunkBytes })
        );

      const described = yield* bench.json(
        Described,
        ["put", "large.bin"],
        line
      );

      assert.strictEqual(described.sha256, sha256);
      assert.isBelow(line.forwarded, 101 * megabyte - stored);
      assert.deepStrictEqual(yield* fs.readDirectory(bench.state), []);

      yield* bench.run(["get", described.id, "--to", "large-copy.bin"]);
      assert.strictEqual(yield* hashOf("large-copy.bin"), sha256);
    }).pipe(Effect.scoped)
  );

  it.effect("starts over when the server no longer has the upload", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { json, line: open, state } = yield* Bench;
      const line = yield* open;
      const sha256 = yield* write("gone.bin", Buffer.alloc(2 * megabyte, 1));
      yield* killDuring(line, ["put", "gone.bin"], megabyte);
      const [saved = ""] = yield* fs.readDirectory(state);
      yield* fs.writeFileString(`${state}/${saved}`, "gone");
      const described = yield* json(Described, ["put", "gone.bin"], line);

      assert.strictEqual(described.sha256, sha256);
    }).pipe(Effect.scoped)
  );

  it.effect("adds the file again when the alias moved on unseen", () =>
    Effect.gen(function* test() {
      const { json, line: open } = yield* Bench;
      const line = yield* open;
      const bytes = Buffer.alloc(2 * megabyte, 4);
      const args = ["put", "moved.bin", "--as", "moved"];
      const sha256 = yield* write("moved.bin", bytes);
      yield* killDuring(line, args, megabyte);
      yield* finishUnseen(bytes);
      yield* write("other.bin", "other contents");
      yield* json(Described, ["put", "other.bin", "--as", "moved"]);
      const described = yield* json(Described, args, line);

      assert.strictEqual(described.sha256, sha256);
      assert.strictEqual(described.version, 3);
    }).pipe(Effect.scoped)
  );

  it.effect.each(["finished", "unfinished"])(
    "starts over when a file changed unnoticed after its upload was %s",
    (stage) =>
      Effect.gen(function* test() {
        const fs = yield* FileSystem.FileSystem;
        const { file, json, line: open, state } = yield* Bench;
        const line = yield* open;
        const name = `quiet-${stage}.bin`;
        const bytes = Buffer.alloc(2 * megabyte, 5);
        yield* write(name, bytes);
        const before = yield* fs.stat(file(name));
        const mtime = Option.getOrThrow(before.mtime);
        yield* killDuring(line, ["put", name], megabyte);

        if (stage === "finished") {
          yield* finishUnseen(bytes);
        }

        const sha256 = yield* write(name, Buffer.alloc(2 * megabyte, 6));
        yield* fs.utimes(file(name), mtime, mtime);
        const described = yield* json(Described, ["put", name], line);

        assert.strictEqual(described.sha256, sha256);
        assert.deepStrictEqual(yield* fs.readDirectory(state), []);
      }).pipe(Effect.scoped)
  );

  it.effect("adds the file again when its item was deleted unseen", () =>
    Effect.gen(function* test() {
      const { json, line: open, run } = yield* Bench;
      const line = yield* open;
      const bytes = Buffer.alloc(2 * megabyte, 7);
      yield* write("deleted.bin", bytes);
      yield* killDuring(line, ["put", "deleted.bin"], megabyte);
      const { id } = yield* finishUnseen(bytes);
      yield* run(["rm", id]);
      const described = yield* json(Described, ["put", "deleted.bin"], line);

      assert.notStrictEqual(described.id, id);
    }).pipe(Effect.scoped)
  );

  it.effect("starts over when the file changed", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { json, line: open, state } = yield* Bench;
      const line = yield* open;
      yield* write("changed.bin", Buffer.alloc(2 * megabyte, 2));
      yield* killDuring(line, ["put", "changed.bin"], megabyte);
      const sha256 = yield* write("changed.bin", Buffer.alloc(2 * megabyte, 3));
      const described = yield* json(Described, ["put", "changed.bin"], line);

      assert.strictEqual(described.sha256, sha256);

      for (const name of yield* fs.readDirectory(state)) {
        yield* fs.remove(`${state}/${name}`);
      }
    }).pipe(Effect.scoped)
  );

  it.effect("survives a dropped connection in one run", () =>
    Effect.gen(function* test() {
      const bench = yield* Bench;
      const line = yield* bench.line;
      const sha256 = yield* write("dropped.bin", largeFile(2));
      line.cutAfter = 80 * megabyte;

      const described = yield* bench.json(
        Described,
        ["put", "dropped.bin"],
        line
      );

      assert.strictEqual(described.sha256, sha256);
      assert.isBelow(line.forwarded, 130 * megabyte);
    }).pipe(Effect.scoped)
  );
});
