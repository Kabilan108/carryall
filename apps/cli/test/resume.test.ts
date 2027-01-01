import { Carryall } from "@carryall/client/api";
import { chunkBytes, TransferFailed, upload } from "@carryall/client/uploader";
import { UploadId, UploadTarget } from "@carryall/contracts/domain";
import { writeHeader } from "@carryall/contracts/routes";
import { BunHttpClient } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { Effect, FileSystem, Option } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { Line } from "./support.ts";
import {
  Bench,
  Described,
  hashOf,
  Put,
  rename,
  reportedBy,
  write,
} from "./support.ts";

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
  }).pipe(
    Effect.map(({ item }) => item),
    Effect.provide(Carryall.layer(url))
  );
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
      const args = ["put", "moved.bin", "--update", "moved"];
      const sha256 = yield* write("moved.bin", bytes);
      yield* killDuring(line, args, megabyte);
      yield* finishUnseen(bytes);
      yield* write("other.bin", "other contents");
      yield* json(Described, ["put", "other.bin", "--update", "moved"]);
      const described = yield* json(Put, args, line);

      assert.strictEqual(described.sha256, sha256);
      assert.strictEqual(described.version, 3);
      assert.strictEqual(described.outcome, "added");
    }).pipe(Effect.scoped)
  );

  it.effect("finishes an interrupted --as", () =>
    Effect.gen(function* test() {
      const { json, line: open } = yield* Bench;
      const line = yield* open;
      const args = ["put", "begun.bin", "--as", "begun"];
      yield* write("begun.bin", Buffer.alloc(2 * megabyte, 8));
      yield* killDuring(line, args, megabyte);
      const described = yield* json(Put, args, line);

      assert.strictEqual(described.alias, "begun");
      assert.strictEqual(described.outcome, "created");
    }).pipe(Effect.scoped)
  );

  it.effect("returns the item an unseen --as made, even after changes", () =>
    Effect.gen(function* test() {
      const { json, line: open } = yield* Bench;
      const line = yield* open;
      const bytes = Buffer.alloc(2 * megabyte, 9);
      const args = ["put", "made.bin", "--as", "made"];
      yield* write("made.bin", bytes);
      yield* killDuring(line, args, megabyte);
      const { id } = yield* finishUnseen(bytes);
      yield* write("later.bin", "later contents");
      yield* json(Described, ["put", "later.bin", "--update", "made"]);
      yield* rename(id, "renamed");
      const described = yield* json(Put, args, line);

      assert.strictEqual(described.id, id);
      assert.strictEqual(described.alias, "renamed");
      assert.strictEqual(described.version, 1);
      assert.strictEqual(described.outcome, "created");
    }).pipe(Effect.scoped)
  );

  it.effect("reports what an unseen --update did", () =>
    Effect.gen(function* test() {
      const { line: open, run } = yield* Bench;
      const line = yield* open;
      const bytes = Buffer.alloc(2 * megabyte, 10);
      const args = ["put", "seen.bin", "--update", "seen"];
      yield* write("seen.bin", "first");
      yield* run(args);
      yield* write("seen.bin", bytes);
      yield* killDuring(line, args, megabyte);
      yield* finishUnseen(bytes);
      const { stdout } = yield* run(args, line);

      assert.include(
        stdout,
        "Added a new version to seen. The previous one was added from testbox on "
      );
    }).pipe(Effect.scoped)
  );

  it.effect("stops before sending the rest when the name was taken", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { line: open, run, state } = yield* Bench;
      const line = yield* open;
      const args = ["put", "late.bin", "--as", "late"];
      yield* write("late.bin", Buffer.alloc(8 * megabyte, 11));
      yield* killDuring(line, args, megabyte);
      yield* write("early.bin", "early");
      yield* run(["put", "early.bin", "--as", "late"]);
      const { error } = yield* reportedBy(args, line);

      assert.strictEqual(error.code, "AliasTaken");
      assert.include(error.message, "early.bin");
      assert.isBelow(line.forwarded, megabyte);

      for (const name of yield* fs.readDirectory(state)) {
        yield* fs.remove(`${state}/${name}`);
      }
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
