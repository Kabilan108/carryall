import {
  Alias,
  EpochMillis,
  Item,
  ItemId,
  ItemKind,
  Sha256,
  Uploaded,
  UploadTarget,
  Version,
} from "@carryall/contracts/domain";
import type { Sender, UploadId } from "@carryall/contracts/domain";
import { AliasTaken, NotFound, Refused } from "@carryall/contracts/errors";
import { reservedAliases } from "@carryall/contracts/routes";
import {
  Array,
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Schema,
  Semaphore,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient, SqlSchema } from "effect/sql";
import type { Statement } from "effect/sql";

import { Blobs } from "./blobs.ts";
import { queueSteps } from "./processing/steps.ts";

export const lifetime = Duration.days(14);

export interface Addition {
  readonly uploadId: UploadId;
  readonly linkId: ItemId | null;
  readonly target: UploadTarget;
  readonly kind: ItemKind;
  readonly folder: boolean;
  readonly url: string | null;
  readonly fileName: string;
  readonly mediaType: string;
  readonly size: number;
  readonly sha256: Sha256;
  readonly device: string;
  readonly addedBy: Sender;
  readonly kept: boolean;
}

export interface ItemChanges {
  readonly kept?: boolean;
  readonly alias?: Alias | null;
}

const ItemRow = Schema.Struct({
  alias: Schema.NullOr(Alias),
  createdAt: EpochMillis,
  id: ItemId,
  kept: Schema.BooleanFromBit,
  kind: ItemKind,
  updatedAt: EpochMillis,
  url: Schema.NullOr(Schema.String),
});

const VersionRow = Schema.Struct({
  ...Version.fields,
  folder: Schema.BooleanFromBit,
  itemId: ItemId,
});

const StoredFile = Schema.Struct({
  fileName: Schema.String,
  mediaType: Schema.String,
  sha256: Sha256,
  size: Schema.Int,
});

export type StoredFile = typeof StoredFile.Type;

export const Target = UploadTarget.pipe(Schema.toTaggedUnion("_tag"));

export const UploadResult = Schema.fromJsonString(
  Schema.Struct({
    itemId: ItemId,
    number: Schema.Int,
    outcome: Uploaded.fields.outcome,
    previous: Uploaded.fields.previous,
  })
);

export type UploadResult = typeof UploadResult.Type;

const encodeResult = Schema.encodeEffect(UploadResult);

const noItem = new NotFound({ what: "item" });

const noFile = new NotFound({ what: "file" });

const checkAlias = (alias: Alias) =>
  reservedAliases.has(alias)
    ? new Refused({ reason: `The name "${alias}" is reserved.` })
    : Effect.void;

const make = Effect.gen(function* make() {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* Blobs;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* Semaphore.make(1);

  const itemRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: ItemRow,
    execute: () => sql`SELECT * FROM items ORDER BY updatedAt DESC, rowid DESC`,
  });

  const itemRow = SqlSchema.findAll({
    Request: ItemId,
    Result: ItemRow,
    execute: (id) => sql`SELECT * FROM items WHERE id = ${id}`,
  });

  const versionColumns = sql`itemId, number, sha256, size, fileName, mediaType,
    folder, device AS "from", addedBy, createdAt, expiresAt,
    CASE (
      SELECT state FROM steps
      WHERE steps.sha256 = versions.sha256 AND name = 'thumbnail'
    ) WHEN 'done' THEN 'ready' WHEN 'none' THEN 'none' WHEN 'failed' THEN 'none'
      ELSE 'pending' END AS thumbnail,
    (SELECT pageCount FROM blobs WHERE blobs.sha256 = versions.sha256) AS pageCount,
    (SELECT seconds FROM blobs WHERE blobs.sha256 = versions.sha256) AS seconds`;

  const versionRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: VersionRow,
    execute: () =>
      sql`SELECT ${versionColumns} FROM versions ORDER BY number DESC`,
  });

  const versionRowsOf = SqlSchema.findAll({
    Request: ItemId,
    Result: VersionRow,
    execute: (id) =>
      sql`SELECT ${versionColumns} FROM versions WHERE itemId = ${id} ORDER BY number DESC`,
  });

  const assemble = (
    rows: readonly (typeof ItemRow.Type)[],
    versions: readonly (typeof VersionRow.Type)[]
  ): readonly Item[] => {
    const byItem = Array.groupBy(versions, ({ itemId }) => itemId);

    return rows.flatMap((row) => {
      const own = (byItem[row.id] ?? []).map(
        ({ itemId: _, ...version }) => new Version(version)
      );

      return Array.isReadonlyArrayNonEmpty(own)
        ? [new Item({ ...row, name: own[0].fileName, versions: own })]
        : [];
    });
  };

  const all = Effect.gen(function* all() {
    return assemble(yield* itemRows(), yield* versionRows());
  }).pipe(Effect.orDie, Effect.withSpan("Items.all"));

  const get = Effect.fn("Items.get")(function* get(id: ItemId) {
    const [item] = assemble(
      yield* itemRow(id).pipe(Effect.orDie),
      yield* versionRowsOf(id).pipe(Effect.orDie)
    );

    return item ?? (yield* noItem);
  });

  const revision = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ value: Schema.Int }),
    execute: () => sql`SELECT value FROM revision`,
  })().pipe(
    Effect.map(({ value }) => value),
    Effect.orDie
  );

  const bumpRevision = sql`UPDATE revision SET value = value + 1`;

  const idWithAlias = Effect.fnUntraced(function* idWithAlias(alias: Alias) {
    const [row] = yield* sql<{
      readonly id: ItemId;
    }>`SELECT id FROM items WHERE alias = ${alias}`.pipe(Effect.orDie);

    return row?.id ?? null;
  });

  const checkFree = Effect.fnUntraced(function* checkFree(
    alias: Alias,
    owner: ItemId | null
  ) {
    const id = yield* idWithAlias(alias);

    yield* id === null || id === owner
      ? Effect.void
      : get(id).pipe(Effect.flatMap((item) => new AliasTaken({ alias, item })));
  });

  const resolveTarget = Effect.fn("Items.resolveTarget")(
    function* resolveTarget(target: UploadTarget) {
      const id = yield* Target.match(target, {
        Alias: ({ alias }) =>
          checkAlias(alias).pipe(Effect.andThen(idWithAlias(alias))),
        Item: (item) => Effect.succeed(item.id),
        NewAlias: ({ alias }) =>
          checkAlias(alias).pipe(
            Effect.andThen(checkFree(alias, null)),
            Effect.as(null)
          ),
        NewItem: () => Effect.succeed(null),
      });

      if (id === null) {
        return null;
      }

      const item = yield* get(id);

      return item.kind === "link"
        ? yield* new Refused({ reason: "A link can't have more versions." })
        : item;
    }
  );

  const checkTarget = Effect.fn("Items.checkTarget")(
    (target: UploadTarget) => resolveTarget(target).pipe(Effect.asVoid),
    changes.withPermits(1)
  );

  const uploaded = Effect.fn("Items.uploaded")(function* uploaded({
    itemId,
    number,
    outcome,
    previous,
  }: UploadResult) {
    const item = yield* get(itemId);
    const version = item.versions.find((one) => one.number === number);

    return version === undefined
      ? yield* new NotFound({ what: "version" })
      : new Uploaded({ item, outcome, previous, version });
  });

  const setKept = Effect.fnUntraced(function* setKept(
    id: ItemId,
    kept: boolean
  ) {
    const now = yield* Clock.currentTimeMillis;
    const expiresAt = kept ? null : now + Duration.toMillis(lifetime);
    yield* sql`UPDATE items SET kept = ${kept ? 1 : 0} WHERE id = ${id}`;
    yield* sql`UPDATE versions SET expiresAt = ${expiresAt} WHERE itemId = ${id}`;
  });

  const takeNumber = SqlSchema.findNonEmpty({
    Request: Schema.Struct({ id: ItemId, now: EpochMillis }),
    Result: Schema.Struct({ number: Schema.Int }),
    execute: ({ id, now }) =>
      sql`UPDATE items SET nextNumber = nextNumber + 1, updatedAt = ${now}
        WHERE id = ${id} RETURNING nextNumber - 1 AS number`,
  });

  const insertVersion = Effect.fnUntraced(function* insertVersion(
    existing: Item | null,
    addition: Addition
  ) {
    const now = yield* Clock.currentTimeMillis;

    const id =
      existing?.id ?? addition.linkId ?? ItemId.make(yield* random.uuidV4());

    const kept = existing?.kept === true || addition.kept;

    if (existing === null) {
      yield* sql`INSERT INTO items ${sql.insert({
        alias: "alias" in addition.target ? addition.target.alias : null,
        createdAt: now,
        id,
        kept: kept ? 1 : 0,
        kind: addition.kind,
        nextNumber: 1,
        updatedAt: now,
        url: addition.url,
      })}`;
    }

    const [taken] = yield* takeNumber({ id, now });

    yield* sql`INSERT INTO versions ${sql.insert({
      ...taken,
      addedBy: addition.addedBy,
      createdAt: now,
      device: addition.device,
      expiresAt: kept ? null : now + Duration.toMillis(lifetime),
      fileName: addition.fileName,
      folder: addition.folder ? 1 : 0,
      itemId: id,
      mediaType: addition.mediaType,
      sha256: addition.sha256,
      size: addition.size,
    })}`;

    yield* queueSteps(sql, sql`sha256 = ${addition.sha256}`);

    return { itemId: id, number: taken.number };
  });

  const isUsed = (sha256: string) =>
    sql`SELECT 1 FROM versions WHERE sha256 = ${sha256} LIMIT 1`.pipe(
      Effect.map(({ length }) => length > 0),
      Effect.orDie
    );

  const add = Effect.fn("Items.add")(
    function* add(addition: Addition) {
      if (addition.linkId !== null) {
        const item = yield* get(addition.linkId).pipe(
          Effect.orElseSucceed(() => null)
        );

        if (item !== null) {
          if (item.kind !== "link" || item.url !== addition.url) {
            return yield* new Refused({
              reason: "That request ID was used for a different link.",
            });
          }

          return new Uploaded({
            item,
            outcome: "unchanged",
            previous: null,
            version: item.versions[0],
          });
        }
      }

      const existing = yield* resolveTarget(addition.target);

      yield* blobs.place(
        addition.uploadId,
        addition.sha256,
        yield* isUsed(addition.sha256)
      );

      const result = yield* Effect.gen(function* record() {
        const newest = existing?.versions[0];

        const unchanged =
          newest?.sha256 === addition.sha256 &&
          newest.folder === addition.folder;

        const recorded: UploadResult =
          existing !== null && unchanged
            ? {
                itemId: existing.id,
                number: newest.number,
                outcome: "unchanged",
                previous: null,
              }
            : {
                ...(yield* insertVersion(existing, addition)),
                outcome: newest === undefined ? "created" : "added",
                previous:
                  newest === undefined
                    ? null
                    : { createdAt: newest.createdAt, from: newest.from },
              };

        const newlyKept = existing !== null && !existing.kept && addition.kept;

        if (newlyKept) {
          yield* setKept(recorded.itemId, true);
        }

        if (!unchanged || newlyKept) {
          yield* bumpRevision;
        }

        if (addition.kind !== "link") {
          const now = yield* Clock.currentTimeMillis;
          yield* sql`UPDATE uploads SET ${sql.update({
            itemId: recorded.itemId,
            result: yield* encodeResult(recorded),
            touchedAt: now,
          })} WHERE id = ${addition.uploadId}`;
        }

        return recorded;
      }).pipe(sql.withTransaction, Effect.orDie);

      if (addition.kind !== "link") {
        yield* blobs.removeUpload(addition.uploadId);
      }

      return yield* uploaded(result);
    },
    Effect.uninterruptible,
    changes.withPermits(1)
  );

  const update = Effect.fn("Items.update")(
    function* update(id: ItemId, { alias, kept }: ItemChanges) {
      const item = yield* get(id);

      if (alias !== undefined && alias !== null) {
        yield* checkAlias(alias);
        yield* checkFree(alias, id);
      }

      yield* Effect.gen(function* record() {
        if (alias !== undefined) {
          yield* sql`UPDATE items SET alias = ${alias} WHERE id = ${id}`;
        }

        if (kept !== undefined && kept !== item.kept) {
          yield* setKept(id, kept);
        }

        yield* bumpRevision;
      }).pipe(sql.withTransaction, Effect.orDie);

      return yield* get(id);
    },
    Effect.uninterruptible,
    changes.withPermits(1)
  );

  const removeWhere = Effect.fnUntraced(
    function* removeWhere(condition: Statement.Fragment) {
      const removed = yield* sql<{
        readonly sha256: string;
      }>`SELECT DISTINCT sha256 FROM versions WHERE ${condition}`;

      if (removed.length === 0) {
        return false;
      }

      yield* Effect.gen(function* record() {
        yield* sql`DELETE FROM versions WHERE ${condition}`;
        yield* sql`DELETE FROM items WHERE id NOT IN (SELECT itemId FROM versions)`;
        yield* bumpRevision;
      }).pipe(sql.withTransaction);

      for (const { sha256 } of removed) {
        if (!(yield* isUsed(sha256))) {
          yield* blobs.remove(sha256);
        }
      }

      return true;
    },
    Effect.orDie,
    Effect.uninterruptible,
    changes.withPermits(1)
  );

  const remove = Effect.fn("Items.remove")((id: ItemId) =>
    removeWhere(sql`itemId = ${id}`).pipe(
      Effect.filterOrFail(
        (removed) => removed,
        () => noItem
      ),
      Effect.asVoid
    )
  );

  const removeVersion = Effect.fn("Items.removeVersion")(
    (id: ItemId, number: number) =>
      removeWhere(sql`itemId = ${id} AND number = ${number}`).pipe(
        Effect.filterOrFail(
          (removed) => removed,
          () => new NotFound({ what: "version" })
        ),
        Effect.asVoid
      )
  );

  const removeExpired = Effect.gen(function* removeExpired() {
    const now = yield* Clock.currentTimeMillis;
    yield* removeWhere(sql`expiresAt <= ${now}`);
  }).pipe(Effect.withSpan("Items.removeExpired"));

  const removeUnusedBlobs = Effect.gen(function* removeUnusedBlobs() {
    const rows = yield* sql<{
      readonly sha256: string;
    }>`SELECT DISTINCT sha256 FROM versions`;

    const used = new Set(rows.map(({ sha256 }) => sha256));

    for (const sha256 of yield* blobs.stored) {
      if (!used.has(sha256)) {
        yield* blobs.remove(sha256);
      }
    }
  }).pipe(
    Effect.orDie,
    changes.withPermits(1),
    Effect.withSpan("Items.removeUnusedBlobs")
  );

  const filesWithPrefix = SqlSchema.findAll({
    Request: Schema.Struct({ name: Schema.String, prefix: Schema.String }),
    Result: StoredFile,
    execute: ({ name, prefix }) =>
      sql`SELECT sha256, size, fileName, mediaType FROM versions
        WHERE sha256 >= ${prefix} AND sha256 < ${`${prefix}g`}
        ORDER BY fileName = ${name} DESC, createdAt DESC`,
  });

  const findFile = Effect.fn("Items.findFile")(function* findFile(
    prefix: string,
    name: string
  ) {
    const files = yield* filesWithPrefix({ name, prefix }).pipe(Effect.orDie);
    const [file] = files;

    return file !== undefined &&
      files.every(({ sha256 }) => sha256 === file.sha256)
      ? file
      : yield* noFile;
  });

  const newestFile = Effect.fn("Items.newestFile")(function* newestFile(
    id: ItemId
  ) {
    const { versions } = yield* get(id);

    return versions[0];
  });

  const newestFileWithAlias = Effect.fn("Items.newestFileWithAlias")(
    function* newestFileWithAlias(alias: Alias) {
      const id = yield* idWithAlias(alias);

      return id === null ? yield* noFile : yield* newestFile(id);
    }
  );

  return {
    add,
    all,
    checkTarget,
    findFile,
    get,
    newestFile,
    newestFileWithAlias,
    remove,
    removeExpired,
    removeUnusedBlobs,
    removeVersion,
    revision,
    update,
    uploaded,
  };
});

export class Items extends Context.Service<
  Items,
  Effect.Success<typeof make>
>()("@carryall/server/items") {
  static readonly layer = Layer.effect(Items, make);
}
