import type { CarryallApi } from "@carryall/contracts/api";
import {
  ItemId,
  ItemKind,
  Sender,
  Upload,
  UploadId,
  UploadTarget,
} from "@carryall/contracts/domain";
import type { Sha256 } from "@carryall/contracts/domain";
import {
  DriveFull,
  HashMismatch,
  NotFound,
  OffsetMismatch,
  Refused,
  UploadIncomplete,
} from "@carryall/contracts/errors";
import {
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Schema,
  Semaphore,
} from "effect";
import type { PlatformError } from "effect";
import { SecureRandom } from "effect/crypto";
import type { HttpApiClient } from "effect/http-api";
import { SqlClient, SqlSchema } from "effect/sql";

import { addToHash, Blobs, nothingHashed } from "./blobs.ts";
import type { HashedStart } from "./blobs.ts";
import { Items, Target, UploadResult } from "./items.ts";
import { Settings } from "./settings.ts";

type Api = HttpApiClient.ForApi<typeof CarryallApi>;

type CreateUpload = Parameters<Api["uploads"]["create"]>[0]["payload"];

type AddLink = Parameters<Api["items"]["addLink"]>[0]["payload"];

interface Writer {
  readonly lock: Semaphore.Semaphore;
  hashed: HashedStart;
  syncing: Fiber.Fiber<void, PlatformError.PlatformError> | null;
  damaged: boolean;
  turn: number;
  stop: Effect.Effect<void>;
}

interface Outcome {
  ending: "complete" | "displaced" | "oversize";
}

const abandonedAfter = Duration.hours(24);

const touchEvery = Duration.hours(1);

const touchAgainAfter = Duration.seconds(1);

const batchBytes = 4 * 1024 * 1024;

const syncEvery = 32 * 1024 * 1024;

const longestFileName = 255;

const linkIdFromRequest = (requestId: string | undefined) => {
  if (requestId === undefined) {
    return null;
  }

  const uuid = requestId.toLowerCase();
  const versionDigit = 14;
  const linkVersion = "8";

  return ItemId.make(
    `${uuid.slice(0, versionDigit)}${linkVersion}${uuid.slice(versionDigit + 1)}`
  );
};

const unsafeInFileName = /[/\p{Cc}\p{Cs}]/u;

const mediaTypePattern = /^[\w.+-]+\/[\w.+-]+$/u;

const UploadRow = Schema.Struct({
  addedBy: Sender,
  device: Schema.String,
  fileName: Schema.String,
  folder: Schema.BooleanFromBit,
  id: UploadId,
  itemId: Schema.NullOr(ItemId),
  kept: Schema.BooleanFromBit,
  kind: ItemKind,
  mediaType: Schema.String,
  result: Schema.NullOr(UploadResult),
  size: Schema.Int,
  target: Schema.fromJsonString(UploadTarget),
  touchedAt: Schema.Int,
});

const encodeTarget = Schema.encodeEffect(Schema.fromJsonString(UploadTarget));

const isUsableFileName = (name: string): boolean =>
  name !== "" &&
  name !== "." &&
  name !== ".." &&
  !unsafeInFileName.test(name) &&
  Buffer.byteLength(name) <= longestFileName;

const cleanMediaType = (mediaType: string): string => {
  const [essence = ""] = mediaType.toLowerCase().split(";");

  return mediaTypePattern.test(essence.trim())
    ? essence.trim()
    : "application/octet-stream";
};

const make = Effect.gen(function* make() {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const blobs = yield* Blobs;
  const items = yield* Items;
  const random = yield* SecureRandom.SecureRandom;
  const { minFreeBytes } = yield* Settings;
  const creating = yield* Semaphore.make(1);
  const scope = yield* Effect.scope;
  const writers = new Map<UploadId, Writer>();

  const openRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: UploadRow,
    execute: () => sql`SELECT * FROM uploads WHERE itemId IS NULL`,
  });

  const rowsWithId = SqlSchema.findAll({
    Request: UploadId,
    Result: UploadRow,
    execute: (id) => sql`SELECT * FROM uploads WHERE id = ${id}`,
  });

  const find = Effect.fnUntraced(function* find(id: UploadId) {
    const [row] = yield* rowsWithId(id).pipe(Effect.orDie);

    return row ?? (yield* new NotFound({ what: "upload" }));
  });

  const storedBytes = (id: UploadId) =>
    fs.stat(blobs.uploadPath(id)).pipe(
      Effect.map(({ size }) => Number(size)),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(0)),
      Effect.orDie
    );

  const createFile = (id: UploadId) =>
    fs.writeFile(blobs.uploadPath(id), new Uint8Array()).pipe(Effect.orDie);

  const touch = Effect.fnUntraced(function* touch(
    id: UploadId,
    touchedAt: number,
    after: Duration.Duration
  ) {
    const now = yield* Clock.currentTimeMillis;

    if (now - touchedAt < Duration.toMillis(after)) {
      return touchedAt;
    }

    yield* sql`UPDATE uploads SET touchedAt = ${now} WHERE id = ${id}`;

    return now;
  }, Effect.orDie);

  const discard = Effect.fnUntraced(function* discard(id: UploadId) {
    yield* sql`DELETE FROM uploads WHERE id = ${id}`;
    yield* blobs.removeUpload(id);
    writers.delete(id);
  }, Effect.orDie);

  const takeOver =
    (id: UploadId) =>
    <A, E, R>(use: (writer: Writer, turn: number) => Effect.Effect<A, E, R>) =>
      Effect.gen(function* takeTurn() {
        yield* find(id);

        const writer = writers.get(id) ?? {
          damaged: false,
          hashed: nothingHashed(),
          lock: Semaphore.makeUnsafe(1),
          stop: Effect.void,
          syncing: null,
          turn: 0,
        };

        writers.set(id, writer);
        writer.turn += 1;
        const { turn } = writer;
        yield* writer.stop;

        return yield* writer.lock.withPermit(use(writer, turn));
      });

  const describe = Effect.fnUntraced(function* describe(
    row: typeof UploadRow.Type
  ) {
    return new Upload({
      id: row.id,
      offset: row.itemId === null ? yield* storedBytes(row.id) : row.size,
      size: row.size,
    });
  });

  const space = Effect.gen(function* space() {
    let reserved = 0;

    for (const row of yield* openRows().pipe(Effect.orDie)) {
      reserved += row.size - (yield* storedBytes(row.id));
    }

    const freeBytes = yield* blobs.freeBytes;

    return { available: freeBytes - reserved - minFreeBytes, freeBytes };
  }).pipe(Effect.withSpan("Uploads.space"));

  const create = Effect.fn("Uploads.create")(function* create(
    payload: CreateUpload,
    device: string
  ) {
    const fileName = payload.fileName.normalize("NFC");

    if (!isUsableFileName(fileName)) {
      return yield* new Refused({ reason: "That file name can't be used." });
    }

    if (payload.kind === "link" || payload.size < 0) {
      return yield* new Refused({ reason: "That isn't a file." });
    }

    yield* items.checkTarget(payload.target);
    const { available, freeBytes } = yield* space;

    if (payload.size > available) {
      return yield* new DriveFull({ freeBytes });
    }

    const id = UploadId.make(yield* random.uuidV4());

    yield* createFile(id);

    yield* sql`INSERT INTO uploads ${sql.insert({
      addedBy: payload.addedBy,
      device,
      fileName,
      folder: payload.folder === true ? 1 : 0,
      id,
      kept: payload.kept ? 1 : 0,
      kind: payload.kind,
      mediaType: cleanMediaType(payload.mediaType),
      size: payload.size,
      target: yield* encodeTarget(payload.target).pipe(Effect.orDie),
      touchedAt: yield* Clock.currentTimeMillis,
    })}`.pipe(Effect.orDie);

    return new Upload({ id, offset: 0, size: payload.size });
  }, creating.withPermits(1));

  const get = Effect.fn("Uploads.get")(function* get(id: UploadId) {
    const { target } = yield* find(id);
    const checked = yield* Effect.exit(items.checkTarget(target));
    const row = yield* find(id);

    if (row.itemId === null) {
      yield* checked;
    }

    return yield* describe(row);
  });

  const settle = Effect.fnUntraced(function* settle(
    id: UploadId,
    writer: Writer
  ) {
    if (writer.syncing !== null) {
      const synced = yield* Fiber.await(writer.syncing);
      writer.damaged ||= Exit.hasDies(synced);
      writer.syncing = null;
    }

    if (writer.damaged) {
      yield* blobs.removeUpload(id);
      writer.damaged = false;
    }
  });

  const startSync = Effect.fnUntraced(function* startSync(
    id: UploadId,
    writer: Writer
  ) {
    const syncing = yield* blobs.sync(id).pipe(Effect.forkIn(scope));
    writer.syncing = syncing;

    return syncing;
  }, Effect.uninterruptible);

  const syncBehind = Effect.fnUntraced(function* syncBehind(
    id: UploadId,
    writer: Writer
  ) {
    const last = writer.syncing?.pollUnsafe();

    if (writer.syncing === null || (last && Exit.isSuccess(last))) {
      yield* startSync(id, writer);
    }
  });

  const receive = Effect.fnUntraced(
    function* receive(
      writer: Writer,
      turn: number,
      { id, size, touchedAt: lastTouched }: typeof UploadRow.Type,
      body: ReadableStream<Uint8Array>,
      offset: number
    ) {
      const room = size - offset;
      let touchedAt = yield* touch(id, lastTouched, touchAgainAfter);
      let stored = offset;
      let synced = offset;
      const file = yield* fs.open(blobs.uploadPath(id), { flag: "a" });
      const reader = body.getReader();
      const batch = new Uint8Array(Math.min(batchBytes, room));
      let filled = 0;
      let received = 0;
      const outcome: Outcome = { ending: "complete" };

      const cancel = Effect.promise(() => reader.cancel()).pipe(
        Effect.ignoreCause,
        Effect.forkDetach,
        Effect.asVoid
      );

      writer.stop = Effect.suspend(() => {
        if (outcome.ending !== "oversize") {
          outcome.ending = "displaced";
        }

        return cancel;
      });

      if (writer.turn !== turn) {
        yield* writer.stop;
      }

      const store = Effect.fnUntraced(function* store(bytes: Uint8Array) {
        const hash = Effect.sync(() => {
          if (writer.hashed.length === stored) {
            addToHash(writer.hashed, bytes);
          }
        });

        writer.damaged = true;

        yield* Effect.all([file.writeAll(bytes), hash], { concurrency: 2 });
        stored += bytes.length;

        if (stored - synced >= syncEvery) {
          yield* syncBehind(id, writer);
          synced = stored;
        }
      });

      const nextChunk = Effect.tryPromise(() => reader.read()).pipe(
        Effect.map(({ value }) => value ?? null),
        Effect.orElseSucceed(() => null)
      );

      let chunk = yield* nextChunk;

      while (chunk !== null) {
        received += chunk.length;

        if (received > room) {
          outcome.ending = "oversize";
          yield* cancel;
          break;
        }

        touchedAt = yield* touch(id, touchedAt, touchEvery);
        let taken = 0;

        while (taken < chunk.length) {
          const part = chunk.subarray(taken, taken + batch.length - filled);
          batch.set(part, filled);
          filled += part.length;
          taken += part.length;

          if (filled === batch.length) {
            yield* store(batch);
            filled = 0;
          }
        }

        chunk = yield* nextChunk;
      }

      yield* store(batch.subarray(0, filled));
      writer.stop = Effect.void;

      if (outcome.ending === "oversize") {
        yield* file.truncate(offset);
      }

      return outcome.ending;
    },
    Effect.scoped,
    Effect.orDie
  );

  const append = Effect.fn("Uploads.append")(function* append(
    id: UploadId,
    offset: number,
    request: Request
  ) {
    return yield* takeOver(id)(
      Effect.fnUntraced(function* appendAlone(writer: Writer, turn: number) {
        yield* settle(id, writer);
        const row = yield* find(id);
        const before = yield* describe(row);

        if (row.itemId !== null || before.offset !== offset) {
          return yield* new OffsetMismatch({ offset: before.offset });
        }

        if (writer.hashed.length > offset) {
          writer.hashed = nothingHashed();
        }

        const room = row.size - offset;

        const tooLong = new Refused({
          reason: "This is longer than the upload's declared size.",
        });

        if (Number(request.headers.get("content-length")) > room) {
          return yield* tooLong;
        }

        if (request.body === null) {
          return before;
        }

        const ending = yield* receive(
          writer,
          turn,
          row,
          request.body,
          offset
        ).pipe(
          Effect.onError(() =>
            writer.damaged
              ? Effect.ignoreCause(settle(id, writer))
              : Effect.void
          )
        );

        writer.damaged = false;

        if (ending !== "displaced") {
          const { touchedAt } = yield* find(id);
          yield* touch(id, touchedAt, touchAgainAfter);
        }

        if (ending === "oversize") {
          return yield* tooLong;
        }

        const after = yield* describe(row);

        return ending === "displaced"
          ? yield* new OffsetMismatch({ offset: after.offset })
          : after;
      }, Effect.uninterruptible)
    );
  });

  const finish = Effect.fn("Uploads.finish")(function* finish(
    id: UploadId,
    expected: Sha256 | null
  ) {
    return yield* takeOver(id)(
      Effect.fnUntraced(function* finishAlone(writer: Writer) {
        const row = yield* find(id);

        if (row.result !== null) {
          return yield* items.uploaded(row.result);
        }

        yield* settle(id, writer);

        const { offset, size } = yield* describe(row);

        if (offset !== size) {
          return yield* new UploadIncomplete({ offset, size });
        }

        if (size === 0) {
          yield* createFile(id);
        }

        const { hashed } = writer;
        writer.hashed = nothingHashed();
        const syncing = yield* startSync(id, writer);
        const sha256 = yield* blobs.hash(id, hashed);
        yield* Effect.orDie(Fiber.join(syncing));
        writer.syncing = null;

        if (expected !== null && expected !== sha256) {
          yield* discard(id);

          return yield* new HashMismatch({ actual: sha256, expected });
        }

        const uploaded = yield* items.add({
          ...row,
          linkId: null,
          sha256,
          uploadId: id,
          url: null,
        });

        writers.delete(id);

        return uploaded;
      })
    );
  });

  const cancel = Effect.fn("Uploads.cancel")((id: UploadId) =>
    takeOver(id)(() => discard(id))
  );

  const addLink = Effect.fn("Uploads.addLink")(function* addLink(
    payload: AddLink,
    device: string
  ) {
    const url = URL.parse(payload.url);

    if (url === null || !["http:", "https:"].includes(url.protocol)) {
      return yield* new Refused({
        reason: "Only http and https links can be added.",
      });
    }

    const contents = new TextEncoder().encode(url.href);
    const uploadId = UploadId.make(yield* random.uuidV4());

    yield* Effect.addFinalizer(() => blobs.removeUpload(uploadId));
    yield* fs
      .writeFile(blobs.uploadPath(uploadId), contents)
      .pipe(Effect.orDie, Effect.uninterruptible);

    yield* Effect.orDie(blobs.sync(uploadId));

    return yield* items
      .add({
        addedBy: payload.addedBy,
        device,
        fileName: `${url.host}${url.pathname}${url.search}`
          .replace(/\/$/u, "")
          .slice(0, longestFileName),
        folder: false,
        kept: payload.kept,
        kind: "link",
        linkId: linkIdFromRequest(payload.requestId),
        mediaType: "text/plain",
        sha256: yield* blobs.hash(uploadId, nothingHashed()),
        size: contents.length,
        target: Target.cases.NewItem.make({}),
        uploadId,
        url: url.href,
      })
      .pipe(
        Effect.map(({ item }) => item),
        Effect.catchTag(["AliasTaken", "NotFound"], Effect.die)
      );
  }, Effect.scoped);

  const removeAbandoned = Effect.gen(function* removeAbandoned() {
    const now = yield* Clock.currentTimeMillis;
    const abandoned = sql`touchedAt <= ${now - Duration.toMillis(abandonedAfter)}`;

    const rows = yield* sql<{
      readonly id: UploadId;
    }>`SELECT id FROM uploads WHERE ${abandoned}`.pipe(Effect.orDie);

    for (const { id } of rows) {
      const isAbandoned =
        sql`SELECT 1 FROM uploads WHERE id = ${id} AND ${abandoned}`.pipe(
          Effect.map(({ length }) => length > 0),
          Effect.orDie
        );

      if (yield* isAbandoned) {
        yield* takeOver(id)(() =>
          Effect.gen(function* discardAbandoned() {
            if (yield* isAbandoned) {
              yield* discard(id);
            }
          })
        ).pipe(Effect.ignore);
      }
    }
  }).pipe(Effect.withSpan("Uploads.removeAbandoned"));

  const removeStrays = Effect.gen(function* removeStrays() {
    const known = new Set<string>((yield* openRows()).map(({ id }) => id));

    for (const name of yield* fs.readDirectory(blobs.uploads)) {
      if (!known.has(name)) {
        yield* fs.remove(`${blobs.uploads}/${name}`);
      }
    }
  }).pipe(Effect.orDie, Effect.withSpan("Uploads.removeStrays"));

  return {
    addLink,
    append,
    cancel,
    create,
    finish,
    get,
    removeAbandoned,
    removeStrays,
    space,
  };
});

export class Uploads extends Context.Service<
  Uploads,
  Effect.Success<typeof make>
>()("@carryall/server/uploads") {
  static readonly layer = Layer.effect(Uploads, make);
}
