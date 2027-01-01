import { CarryallApi } from "@carryall/contracts/api";
import {
  Item,
  ItemId,
  Sha256,
  Upload,
  Uploaded,
  UploadId,
  UploadTarget,
  Version,
} from "@carryall/contracts/domain";
import {
  HashMismatch,
  NotFound,
  UploadIncomplete,
} from "@carryall/contracts/errors";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Stream } from "effect";
import { HttpServer, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiTest } from "effect/http-api";
import { TestClock } from "effect/testing";

import { Carryall } from "./api.ts";
import type { SendRange } from "./uploader.ts";
import { chunkBytes, TransferFailed, upload } from "./uploader.ts";

const sha256 = Sha256.make("a".repeat(64));

const [newItem] = UploadTarget.members;

const fileSize = chunkBytes * 2 + 10;

const item = new Item({
  alias: null,
  createdAt: 0,
  id: ItemId.make("item"),
  kept: false,
  kind: "file",
  name: "a.bin",
  updatedAt: 0,
  url: null,
  versions: [
    new Version({
      addedBy: "you",
      createdAt: 0,
      expiresAt: null,
      fileName: "a.bin",
      folder: false,
      from: "sietch",
      mediaType: "application/octet-stream",
      number: 1,
      pageCount: null,
      seconds: null,
      sha256,
      size: fileSize,
      thumbnail: "none",
    }),
  ],
});

const uploaded = new Uploaded({
  item,
  outcome: "created",
  previous: null,
  version: item.versions[0],
});

interface Stored {
  readonly size: number;
  offset: number;
}

class MemoryServer {
  readonly uploads = new Map<string, Stored>();
  created = 0;
  reads = 0;
  failingReads = 0;
  cutAnswers = 0;
  finishes: (Sha256 | null)[] = [];
  readonly corrupt: boolean;

  constructor(options?: { readonly corrupt: boolean }) {
    this.corrupt = options?.corrupt ?? false;
  }

  add(id: string, size: number, offset: number): UploadId {
    this.uploads.set(id, { offset, size });

    return UploadId.make(id);
  }

  find(id: string): Effect.Effect<Stored, NotFound> {
    const found = this.uploads.get(id);

    return found === undefined
      ? Effect.fail(new NotFound({ what: "upload" }))
      : Effect.succeed(found);
  }

  get layer(): Layer.Layer<Carryall> {
    return Layer.effect(
      Carryall,
      HttpApiTest.groups(CarryallApi, ["uploads"])
    ).pipe(
      Layer.provide(
        HttpApiBuilder.group(CarryallApi, "uploads", (handlers) =>
          handlers
            .handle("create", ({ payload }) =>
              Effect.sync(() => {
                this.created += 1;
                const id = this.add(`new-${this.created}`, payload.size, 0);

                return new Upload({ id, offset: 0, size: payload.size });
              })
            )
            .handleRaw("get", ({ params }) => {
              this.reads += 1;

              if (this.failingReads > 0) {
                this.failingReads -= 1;

                return Effect.succeed(
                  HttpServerResponse.empty({ status: 502 })
                );
              }

              return this.find(params.id).pipe(
                Effect.map((found) => new Upload({ id: params.id, ...found }))
              );
            })
            .handle("finish", ({ params, payload }) =>
              Effect.gen({ self: this }, function* finish() {
                const { offset, size } = yield* this.find(params.id);
                this.finishes.push(payload.sha256);

                if (offset < size) {
                  return yield* new UploadIncomplete({ offset, size });
                }

                if (this.cutAnswers > 0) {
                  this.cutAnswers -= 1;

                  return HttpServerResponse.stream(
                    Stream.make('{"id":').pipe(
                      Stream.encodeText,
                      Stream.concat(Stream.fail("connection lost"))
                    ),
                    { contentType: "application/json" }
                  );
                }

                if (this.corrupt) {
                  return yield* new HashMismatch({
                    actual: "b",
                    expected: "a",
                  });
                }

                return uploaded;
              })
            )
            .handle("cancel", () => Effect.void)
        )
      ),
      Layer.provide(HttpServer.layerServices)
    );
  }
}

type Outcome = { readonly stores: number; readonly status?: number } | "ok";

const run = Effect.fnUntraced(function* run(options: {
  readonly server: MemoryServer;
  readonly outcomes?: readonly Outcome[];
  readonly otherwise?: Outcome;
  readonly resume?: UploadId;
}) {
  const { server } = options;
  const outcomes = [...(options.outcomes ?? [])];
  const starts: number[] = [];
  const progress: number[] = [];
  const started: string[] = [];
  let startedFirst = true;

  const send: SendRange = ({ end, onProgress, path, start }) =>
    Effect.suspend(() => {
      starts.push(start);
      startedFirst &&= started.length === 1;
      const outcome = outcomes.shift() ?? options.otherwise ?? "ok";
      const target = server.uploads.get(path.split("/")[3] ?? "");
      const stores = outcome === "ok" ? end - start : outcome.stores;

      if (target?.offset === start) {
        target.offset += stores;
      }

      onProgress(stores);

      if (outcome === "ok") {
        return Effect.void;
      }

      return Effect.fail(
        new TransferFailed(
          outcome.status === undefined
            ? { cause: "dropped" }
            : { cause: "refused", status: outcome.status }
        )
      );
    });

  const fiber = yield* upload({
    onProgress: (sent) => {
      progress.push(sent);
    },
    onStarted: (id) =>
      Effect.sleep("1 second").pipe(
        Effect.andThen(
          Effect.sync(() => {
            started.push(id);
          })
        )
      ),
    payload: {
      addedBy: "you",
      fileName: "a.bin",
      kept: false,
      kind: "file",
      mediaType: "application/octet-stream",
      size: fileSize,
      target: newItem.make({}),
    },
    resume: options.resume ?? null,
    send,
    sha256: Effect.succeed(sha256),
  }).pipe(Effect.provide(server.layer), Effect.forkChild);

  yield* TestClock.adjust("10 minutes");
  const exit = yield* Fiber.await(fiber);

  return { exit, progress, started, startedFirst, starts };
});

describe("upload", () => {
  it.effect("sends chunks in order and finishes with the hash", () =>
    Effect.gen(function* test() {
      const server = new MemoryServer();
      const result = yield* run({ server });

      assert.deepStrictEqual(result.exit, Exit.succeed(uploaded));
      assert.deepStrictEqual(result.starts, [0, chunkBytes, chunkBytes * 2]);
      assert.deepStrictEqual(server.finishes, [sha256]);
      assert.strictEqual(server.reads, 0);
      assert.strictEqual(result.progress[0], 0);
      assert.isTrue(result.startedFirst);
      assert.strictEqual(result.progress.at(-1), fileSize);
    })
  );

  it.effect("continues from the bytes the server kept", () =>
    Effect.gen(function* test() {
      const server = new MemoryServer();
      const result = yield* run({ outcomes: [{ stores: 1000 }], server });

      assert.isTrue(Exit.isSuccess(result.exit));
      assert.deepStrictEqual(result.starts.slice(0, 2), [0, 1000]);
      assert.strictEqual(server.created, 1);
    })
  );

  it.effect("keeps retrying while bytes arrive", () =>
    Effect.gen(function* test() {
      const outcomes = Array.from({ length: 20 }, () => ({ stores: 1 }));
      const result = yield* run({ outcomes, server: new MemoryServer() });

      assert.isTrue(Exit.isSuccess(result.exit));
      assert.strictEqual(result.starts[20], 20);
    })
  );

  it.effect("stops after six retries without progress", () =>
    Effect.gen(function* test() {
      const result = yield* run({
        otherwise: { stores: 0 },
        server: new MemoryServer(),
      });

      assert.isTrue(Exit.isFailure(result.exit));
      assert.strictEqual(result.starts.length, 7);
    })
  );

  it.effect.each([400, 403, 404, 413, 507])("does not retry a %i", (status) =>
    Effect.gen(function* test() {
      const result = yield* run({
        otherwise: { status, stores: 0 },
        server: new MemoryServer(),
      });

      assert.isTrue(Exit.isFailure(result.exit));
      assert.strictEqual(result.starts.length, 1);
    })
  );

  it.effect("reads the offset again when the server disagrees", () =>
    Effect.gen(function* test() {
      const result = yield* run({
        outcomes: [{ status: 409, stores: 500 }],
        server: new MemoryServer(),
      });

      assert.isTrue(Exit.isSuccess(result.exit));
      assert.deepStrictEqual(result.starts.slice(0, 2), [0, 500]);
    })
  );

  it.effect("waits out a proxy error the API does not declare", () =>
    Effect.gen(function* test() {
      const server = new MemoryServer();
      server.failingReads = 3;
      const result = yield* run({ outcomes: [{ stores: 0 }], server });

      assert.isTrue(Exit.isSuccess(result.exit));
      assert.strictEqual(server.reads, 4);
    })
  );

  it.effect("resumes and reports progress from the stored offset", () =>
    Effect.gen(function* test() {
      const server = new MemoryServer();
      const resume = server.add("old", fileSize, chunkBytes + 5);
      const result = yield* run({ resume, server });

      assert.isTrue(Exit.isSuccess(result.exit));
      assert.strictEqual(server.created, 0);
      assert.deepStrictEqual(result.started, ["old"]);
      assert.deepStrictEqual(result.starts, [
        chunkBytes + 5,
        chunkBytes * 2 + 5,
      ]);
      assert.strictEqual(result.progress[0], chunkBytes + 5);
    })
  );

  it.effect("starts over when the upload is gone or is another size", () =>
    Effect.gen(function* test() {
      const server = new MemoryServer();
      const gone = yield* run({ resume: UploadId.make("gone"), server });
      const other = server.add("other", 3, 1);
      const resized = yield* run({ resume: other, server });

      assert.deepStrictEqual(gone.started, ["new-1"]);
      assert.deepStrictEqual(resized.started, ["new-2"]);
      assert.isTrue(Exit.isSuccess(resized.exit));
    })
  );

  it.effect("asks again when the answer to finish is cut off", () =>
    Effect.gen(function* test() {
      const server = new MemoryServer();
      server.cutAnswers = 1;
      const result = yield* run({ server });
      const unlucky = new MemoryServer();
      unlucky.cutAnswers = 100;
      const never = yield* run({ server: unlucky });

      assert.deepStrictEqual(result.exit, Exit.succeed(uploaded));
      assert.strictEqual(server.finishes.length, 2);
      assert.isTrue(Exit.isFailure(never.exit));
      assert.strictEqual(unlucky.finishes.length, 7);
    })
  );

  it.effect("does not retry contents that fail the hash check", () =>
    Effect.gen(function* test() {
      const server = new MemoryServer({ corrupt: true });
      const result = yield* run({ server });

      assert.isTrue(Exit.isFailure(result.exit));
      assert.strictEqual(server.finishes.length, 1);
    })
  );
});
