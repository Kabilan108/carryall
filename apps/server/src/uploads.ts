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
  FileSystem,
  Layer,
  Schema,
  Semaphore,
} from "effect";
import { SecureRandom } from "effect/crypto";
import type { HttpApiClient } from "effect/http-api";
import { SqlClient, SqlSchema } from "effect/sql";

import { Blobs } from "./blobs.ts";
import { Items, Target, UploadResult } from "./items.ts";
import { Settings } from "./settings.ts";

type Api = HttpApiClient.ForApi<typeof CarryallApi>;

type CreateUpload = Parameters<Api["uploads"]["create"]>[0]["payload"];

type AddLink = Parameters<Api["items"]["addLink"]>[0]["payload"];

interface Writer {
  readonly lock: Semaphore.Semaphore;
  turn: number;
  stop: Effect.Effect<void>;
}

interface Outcome {
  ending: "complete" | "displaced" | "oversize";
}

const abandonedAfter = Duration.hours(24);

const touchEvery = Duration.hours(1);

const batchBytes = 4 * 1024 * 1024;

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

  const touch = Effect.fnUntraced(function* touch(id: UploadId) {
    const now = yield* Clock.currentTimeMillis;
    yield* sql`UPDATE uploads SET touchedAt = ${now} WHERE id = ${id}`;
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
          lock: Semaphore.makeUnsafe(1),
          stop: Effect.void,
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

    yield* fs
      .writeFile(blobs.uploadPath(id), new Uint8Array())
      .pipe(Effect.orDie);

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

  const receive = Effect.fnUntraced(
    function* receive(
      writer: Writer,
      turn: number,
      id: UploadId,
      body: ReadableStream<Uint8Array>,
      room: number
    ) {
      yield* touch(id);
      let touchedAt = yield* Clock.currentTimeMillis;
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
        outcome.ending = "displaced";

        return cancel;
      });

      if (writer.turn !== turn) {
        yield* writer.stop;
      }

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

        const now = yield* Clock.currentTimeMillis;

        if (now - touchedAt >= Duration.toMillis(touchEvery)) {
          yield* touch(id);
          touchedAt = now;
        }

        let taken = 0;

        while (taken < chunk.length) {
          const part = chunk.subarray(taken, taken + batch.length - filled);
          batch.set(part, filled);
          filled += part.length;
          taken += part.length;

          if (filled === batch.length) {
            yield* file.writeAll(batch);
            filled = 0;
          }
        }

        chunk = yield* nextChunk;
      }

      yield* file.writeAll(batch.subarray(0, filled));
      writer.stop = Effect.void;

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
        const row = yield* find(id);
        const before = yield* describe(row);

        if (row.itemId !== null || before.offset !== offset) {
          return yield* new OffsetMismatch({ offset: before.offset });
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

        const ending = yield* receive(writer, turn, id, request.body, room);

        if (ending !== "displaced") {
          yield* touch(id);
        }

        if (ending === "oversize") {
          yield* fs.truncate(blobs.uploadPath(id), offset).pipe(Effect.orDie);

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
      Effect.fnUntraced(function* finishAlone() {
        const row = yield* find(id);

        if (row.result !== null) {
          return yield* items.uploaded(row.result);
        }

        const { offset, size } = yield* describe(row);

        if (offset !== size) {
          return yield* new UploadIncomplete({ offset, size });
        }

        const sha256 = yield* blobs.seal(id);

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
        sha256: yield* blobs.seal(uploadId),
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
