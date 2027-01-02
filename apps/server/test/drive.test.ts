import type { UploadId } from "@carryall/contracts/domain";
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Blobs } from "../src/blobs.ts";
import { Database } from "../src/database.ts";
import { Items } from "../src/items.ts";
import { Uploads } from "../src/uploads.ts";
import {
  TestPlatform,
  bytes,
  eventually,
  filesIn,
  newItem,
  settingsFor,
  sha256,
  temporaryFolder,
} from "./harness.ts";

type Sync = FileSystem.File["sync"];

const long = "0123456789abcdef".repeat(2.5 * 1024 * 1024);

const broken: Sync = FileSystem.FileSystem.use((fs) =>
  fs.access("/nowhere")
).pipe(Effect.provide(BunServices.layer));

interface Drive {
  readonly syncAt?: (path: string, sync: Sync) => Sync;
  readonly beforeOpening?: (flag: string | undefined) => Sync;
  readonly remove?: (remove: Sync) => Sync;
  readonly writeAll?: (
    writeAll: FileSystem.File["writeAll"]
  ) => FileSystem.File["writeAll"];
}

const driveWith = ({
  beforeOpening = () => Effect.void,
  remove = (real) => real,
  syncAt = (_path, sync) => sync,
  writeAll = (real) => real,
}: Drive) =>
  Layer.effect(
    FileSystem.FileSystem,
    FileSystem.FileSystem.pipe(
      Effect.map((fs) => ({
        ...fs,
        open: (...[path, options]: Parameters<typeof fs.open>) =>
          Effect.suspend(() => beforeOpening(options?.flag)).pipe(
            Effect.andThen(fs.open(path, options)),
            Effect.map((file) =>
              Object.defineProperties(file, {
                sync: { value: syncAt(path, file.sync) },
                writeAll: { value: writeAll(file.writeAll.bind(file)) },
              })
            )
          ),
        remove: (...args: Parameters<typeof fs.remove>) =>
          remove(fs.remove(...args)),
      }))
    )
  );

const uploadsOn = (folder: string, drive: Drive = {}) => {
  const files = driveWith(drive);

  return Uploads.layer.pipe(
    Layer.provideMerge(Items.layer),
    Layer.provideMerge(Blobs.layer),
    Layer.provide([Database, SecureRandom.layerWebCrypto]),
    Layer.provide(settingsFor(folder)),
    Layer.provide(files)
  );
};

const once = (outcome: Sync) => {
  let calls = 0;

  return (real: Sync): Sync =>
    Effect.suspend(() => {
      calls += 1;

      return calls === 1 ? outcome : real;
    });
};

const firstSyncIn = (folder: string, outcome: Sync) => {
  const first = once(outcome);

  return (path: string, sync: Sync): Sync =>
    path.startsWith(folder) ? first(sync) : sync;
};

const create = (size: number) =>
  Uploads.use((uploads) =>
    uploads.create(
      {
        addedBy: "you",
        fileName: "a.bin",
        kept: false,
        kind: "file",
        mediaType: "",
        size,
        target: newItem,
      },
      "sietch"
    )
  );

const send = (
  id: UploadId,
  body: string | ReadableStream<Uint8Array>,
  offset = 0
) =>
  Uploads.use((uploads) =>
    uploads.append(
      id,
      offset,
      new Request("http://localhost", { body, method: "PATCH" })
    )
  );

const stored = (id: UploadId) =>
  Uploads.use((uploads) =>
    uploads.get(id).pipe(Effect.map(({ offset }) => offset))
  );

const contentsOf = Effect.fnUntraced(function* contentsOf(hash: string) {
  const fs = yield* FileSystem.FileSystem;
  const blobs = yield* Blobs;

  return yield* fs.readFileString(blobs.blobPath(hash));
});

describe("a failing drive", () => {
  it.effect("makes the client send again what it couldn't sync", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      yield* Effect.gen(function* fail() {
        const uploads = yield* Uploads;
        const { id } = yield* create(long.length);
        yield* send(id, long);

        const early = yield* Effect.flip(uploads.finish(id, null));
        assert.strictEqual(early._tag, "UploadIncomplete");
        assert.strictEqual(yield* stored(id), 0);

        const other = long.replaceAll("0", "x");
        yield* send(id, other);
        const { version } = yield* uploads.finish(id, null);
        assert.strictEqual(version.sha256, sha256(other));
        assert.isTrue((yield* contentsOf(version.sha256)) === other);
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            syncAt: firstSyncIn(`${folder}/uploads/`, broken),
          })
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("is remembered after a restart", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      const id = yield* Effect.gen(function* fail() {
        const upload = yield* create(long.length);
        yield* send(upload.id, long);
        yield* eventually(stored(upload.id), (offset) => offset === 0);

        return upload.id;
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            syncAt: firstSyncIn(`${folder}/uploads/`, broken),
          })
        )
      );

      assert.strictEqual(
        yield* stored(id).pipe(Effect.provide(uploadsOn(folder))),
        0
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("never lets a retry skip the last sync", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      yield* Effect.gen(function* fail() {
        const uploads = yield* Uploads;
        const { id } = yield* create(3);
        yield* send(id, "abc");

        const failed = yield* Effect.exit(uploads.finish(id, null));
        assert.isTrue(Exit.hasDies(failed));
        assert.strictEqual(yield* stored(id), 0);

        yield* send(id, "xyz");
        const { version } = yield* uploads.finish(id, null);
        assert.strictEqual(version.sha256, sha256("xyz"));
        assert.strictEqual(yield* contentsOf(version.sha256), "xyz");
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            syncAt: firstSyncIn(`${folder}/uploads/`, broken),
          })
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect.each(["xyz", "wxyz"])(
    "leaves no gap when a sync fails just as %s arrives",
    (more) =>
      Effect.gen(function* test() {
        const folder = yield* temporaryFolder;
        const failing = yield* Deferred.make<boolean>();
        const removed = yield* Deferred.make<boolean>();
        let sending = false;

        const drive: Drive = {
          beforeOpening: (flag) =>
            sending && flag === "a"
              ? Deferred.succeed(failing, true).pipe(
                  Effect.andThen(Deferred.await(removed))
                )
              : Effect.void,
          remove: (remove) =>
            remove.pipe(Effect.tap(() => Deferred.succeed(removed, true))),
          syncAt: firstSyncIn(
            `${folder}/uploads/`,
            Deferred.await(failing).pipe(Effect.andThen(broken))
          ),
        };

        yield* Effect.gen(function* fail() {
          const uploads = yield* Uploads;
          const contents = `${long}xyz`;
          const { id } = yield* create(contents.length);
          yield* send(id, long);
          sending = true;

          const next = new ReadableStream<Uint8Array>({
            start: (controller) => {
              controller.enqueue(bytes(more));
              controller.close();
            },
          });

          const late = yield* send(id, next, long.length).pipe(
            Effect.exit,
            Effect.forkChild
          );

          yield* Effect.promise(() => Bun.sleep(200));
          yield* Deferred.succeed(failing, true);
          yield* Fiber.join(late);
          assert.strictEqual(yield* stored(id), 0);

          yield* send(id, contents);
          const { version } = yield* uploads.finish(id, null);
          assert.strictEqual(version.sha256, sha256(contents));
          assert.isTrue((yield* contentsOf(version.sha256)) === contents);
        }).pipe(Effect.provide(uploadsOn(folder, drive)));
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect.each(["abc", long])(
    "never publishes what it can neither sync nor remove %#",
    (contents) =>
      Effect.gen(function* test() {
        const folder = yield* temporaryFolder;
        const fs = yield* FileSystem.FileSystem;
        let path = "";
        let stuck = true;

        const damaged: Sync = Effect.suspend(() =>
          fs.open(path, { flag: "r+" })
        ).pipe(
          Effect.flatMap((file) => file.writeAll(bytes("x"))),
          Effect.scoped,
          Effect.andThen(broken)
        );

        yield* Effect.gen(function* fail() {
          const uploads = yield* Uploads;
          const { id } = yield* create(contents.length);
          path = `${folder}/uploads/${id}`;
          yield* send(id, contents);

          for (let attempt = 0; attempt < 3; attempt += 1) {
            const exit = yield* Effect.exit(uploads.finish(id, null));
            assert.isTrue(Exit.hasDies(exit));
          }

          stuck = false;
          const cleared = yield* Effect.flip(uploads.finish(id, null));
          assert.strictEqual(cleared._tag, "UploadIncomplete");

          yield* send(id, contents);
          const { version } = yield* uploads.finish(id, null);
          assert.strictEqual(version.sha256, sha256(contents));
          assert.isTrue((yield* contentsOf(version.sha256)) === contents);
        }).pipe(
          Effect.provide(
            uploadsOn(folder, {
              remove: (real) => Effect.suspend(() => (stuck ? broken : real)),
              syncAt: firstSyncIn(`${folder}/uploads/`, damaged),
            })
          )
        );
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("isn't hidden by a later sync that works", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const failed = yield* Deferred.make<boolean>();

      yield* Effect.gen(function* fail() {
        const uploads = yield* Uploads;
        const { id } = yield* create(long.length * 2);

        const later = Deferred.await(failed).pipe(Effect.as(bytes(long)));

        const body = yield* Stream.toReadableStreamEffect(
          Stream.concat(Stream.make(bytes(long)), Stream.fromEffect(later))
        );

        yield* send(id, body);
        const failure = yield* Effect.flip(uploads.finish(id, null));
        assert.strictEqual(failure._tag, "UploadIncomplete");
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            remove: once(
              Deferred.succeed(failed, true).pipe(Effect.andThen(broken))
            ),
            syncAt: firstSyncIn(`${folder}/uploads/`, broken),
          })
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect.each([null, sha256("abc")])(
    "never publishes what it couldn't write, with hash %s",
    (expected) =>
      Effect.gen(function* test() {
        const folder = yield* temporaryFolder;
        let failing = true;

        yield* Effect.gen(function* fail() {
          const uploads = yield* Uploads;
          const { id } = yield* create(3);
          assert.isTrue(Exit.hasDies(yield* Effect.exit(send(id, "abc"))));

          assert.isTrue(
            Exit.hasDies(yield* Effect.exit(uploads.finish(id, expected)))
          );

          failing = false;
          const cleared = yield* Effect.flip(uploads.finish(id, expected));
          assert.strictEqual(cleared._tag, "UploadIncomplete");

          yield* send(id, "abc");
          const { version } = yield* uploads.finish(id, expected);
          assert.strictEqual(yield* contentsOf(version.sha256), "abc");
        }).pipe(
          Effect.provide(
            uploadsOn(folder, {
              remove: (real) => Effect.suspend(() => (failing ? broken : real)),
              writeAll: (real) => (contents) =>
                failing
                  ? real(bytes("xbc")).pipe(Effect.andThen(broken))
                  : real(contents),
            })
          )
        );
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("is remembered after a restart when a write fails", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      const id = yield* Effect.gen(function* fail() {
        const upload = yield* create(3);
        yield* Effect.exit(send(upload.id, "abc"));

        return upload.id;
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            writeAll: (real) => () =>
              real(bytes("xbc")).pipe(Effect.andThen(broken)),
          })
        )
      );

      assert.strictEqual(
        yield* stored(id).pipe(Effect.provide(uploadsOn(folder))),
        0
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect.each(["a", "r+"])(
    "keeps an upload it couldn't open for a moment, flag %s",
    (flag) =>
      Effect.gen(function* test() {
        const folder = yield* temporaryFolder;
        let failing = false;

        yield* Effect.gen(function* fail() {
          const uploads = yield* Uploads;
          const { id } = yield* create(6);
          yield* send(id, "abc");

          if (flag === "a") {
            failing = true;
            yield* Effect.exit(send(id, "def", 3));
            failing = false;
            assert.strictEqual(yield* stored(id), 3);
          }

          yield* send(id, "def", 3);
          failing = true;

          assert.strictEqual(
            Exit.hasDies(yield* Effect.exit(uploads.finish(id, null))),
            flag === "r+"
          );

          failing = false;
          const { version } = yield* uploads.finish(id, null);
          assert.strictEqual(version.sha256, sha256("abcdef"));
        }).pipe(
          Effect.provide(
            uploadsOn(folder, {
              beforeOpening: (opened) =>
                failing && opened === flag ? broken : Effect.void,
            })
          )
        );
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect.each(["the same", "the same, after failing twice,", "another"])(
    "never trusts a file left behind by a failed finish, %s upload",
    (next) =>
      Effect.gen(function* test() {
        const folder = yield* temporaryFolder;
        const fs = yield* FileSystem.FileSystem;
        let opens = true;

        yield* Effect.gen(function* fail() {
          const uploads = yield* Uploads;
          const blobs = yield* Blobs;
          const left = yield* create(3);
          yield* send(left.id, "abc");

          assert.isTrue(
            Exit.hasDies(yield* Effect.exit(uploads.finish(left.id, null)))
          );

          if (next.includes("twice")) {
            opens = false;

            assert.isTrue(
              Exit.hasDies(yield* Effect.exit(uploads.finish(left.id, null)))
            );

            opens = true;
          }

          yield* fs.writeFileString(blobs.blobPath(sha256("abc")), "xbc");

          if (next !== "another") {
            const failure = yield* Effect.flip(
              uploads.finish(left.id, sha256("abc"))
            );

            assert.strictEqual(failure._tag, "HashMismatch");
          }

          const { id } = yield* create(3);
          yield* send(id, "abc");
          const { version } = yield* uploads.finish(id, sha256("abc"));
          assert.strictEqual(yield* contentsOf(version.sha256), "abc");
        }).pipe(
          Effect.provide(
            uploadsOn(folder, {
              beforeOpening: (flag) =>
                !opens && flag === "r+" ? broken : Effect.void,
              syncAt: firstSyncIn(`${folder}/blobs/`, broken),
            })
          )
        );
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("doesn't hold up an empty file", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      yield* Effect.gen(function* fail() {
        const uploads = yield* Uploads;
        const { id } = yield* create(0);

        assert.isTrue(
          Exit.hasDies(yield* Effect.exit(uploads.finish(id, null)))
        );

        const { version } = yield* uploads.finish(id, null);
        assert.strictEqual(version.sha256, sha256(""));
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            syncAt: firstSyncIn(`${folder}/uploads/`, broken),
          })
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("gets another folder sync before a retry succeeds", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const synced: string[] = [];
      const failFirst = firstSyncIn(`${folder}/blobs/`, broken);

      yield* Effect.gen(function* fail() {
        const uploads = yield* Uploads;
        const { id } = yield* create(3);
        yield* send(id, "abc");

        assert.isTrue(
          Exit.hasDies(yield* Effect.exit(uploads.finish(id, null)))
        );

        synced.length = 0;
        const { version } = yield* uploads.finish(id, null);

        assert.include(synced, `${folder}/blobs/${version.sha256.slice(0, 2)}`);
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            syncAt: (path, sync) =>
              failFirst(path, sync).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    synced.push(path);
                  })
                )
              ),
          })
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("keeps an upload whose client leaves while it syncs", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const ready = yield* Deferred.make<boolean>();
      const slow = Effect.asVoid(Deferred.await(ready));

      yield* Effect.gen(function* leave() {
        const uploads = yield* Uploads;
        const { id } = yield* create(long.length);
        yield* send(id, long);

        const leaving = yield* Effect.forkChild(uploads.finish(id, null));
        yield* Effect.promise(() => Bun.sleep(200));
        yield* Fiber.interrupt(leaving);
        assert.deepStrictEqual(yield* filesIn(`${folder}/uploads`), [id]);

        yield* Deferred.succeed(ready, true);
        const { version } = yield* uploads.finish(id, null);
        assert.strictEqual(version.sha256, sha256(long));
      }).pipe(
        Effect.provide(
          uploadsOn(folder, { syncAt: firstSyncIn(`${folder}/uploads/`, slow) })
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("takes the contents again once it has space", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* temporaryFolder;

      yield* Effect.gen(function* fill() {
        const uploads = yield* Uploads;
        const { id } = yield* create(5);
        const path = `${folder}/uploads/${id}`;

        yield* fs.remove(path);
        yield* fs.symlink("/dev/full", path);
        assert.isTrue(Exit.hasDies(yield* Effect.exit(send(id, "abc"))));

        yield* send(id, "12345");

        const { version } = yield* uploads.finish(id, null);
        assert.strictEqual(version.sha256, sha256("12345"));
      }).pipe(Effect.provide(uploadsOn(folder)));
    }).pipe(Effect.provide(TestPlatform))
  );
});

describe("contents that are already stored", () => {
  it.effect("stay in place when they are uploaded again", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const fs = yield* FileSystem.FileSystem;

      yield* Effect.gen(function* twice() {
        const uploads = yield* Uploads;
        const blobs = yield* Blobs;
        const path = blobs.blobPath(sha256("abc"));

        const upload = Effect.gen(function* upload() {
          const { id } = yield* create(3);
          yield* send(id, "abc");
          yield* uploads.finish(id, null);

          return (yield* fs.stat(path)).ino;
        });

        assert.deepStrictEqual(yield* upload, yield* upload);
      }).pipe(Effect.provide(uploadsOn(folder)));
    }).pipe(Effect.provide(TestPlatform))
  );
});

describe("two writers on one upload", () => {
  it.effect("keep none of the bytes of one that sent too many", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const writing = yield* Deferred.make<boolean>();
      const ready = yield* Deferred.make<boolean>();

      yield* Effect.gen(function* race() {
        const uploads = yield* Uploads;
        const { id } = yield* create(5);

        const tooLong = yield* Stream.toReadableStreamEffect(
          Stream.make(bytes("abc"), bytes("def"))
        );

        const first = yield* send(id, tooLong).pipe(
          Effect.flip,
          Effect.forkChild
        );

        yield* Deferred.await(writing);
        const second = yield* Effect.forkChild(send(id, "12345"));
        yield* Effect.promise(() => Bun.sleep(100));
        yield* Deferred.succeed(ready, true);

        assert.strictEqual((yield* Fiber.join(first))._tag, "Refused");
        assert.strictEqual((yield* Fiber.join(second)).offset, 5);

        const { version } = yield* uploads.finish(id, null);
        assert.strictEqual(yield* contentsOf(version.sha256), "12345");
      }).pipe(
        Effect.provide(
          uploadsOn(folder, {
            writeAll: (real) => (contents) =>
              Deferred.succeed(writing, true).pipe(
                Effect.andThen(Deferred.await(ready)),
                Effect.andThen(real(contents))
              ),
          })
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );
});
