import { CarryallApi, ItemList } from "@carryall/contracts/api";
import type { ItemKind, SearchHit, Sender } from "@carryall/contracts/domain";
import {
  ArchiveContents,
  FoundText,
  Item,
  ItemId,
  Sha256,
  Status,
  Upload,
  Uploaded,
  UploadId,
  UploadTarget,
  Version,
} from "@carryall/contracts/domain";
import { NotFound, Refused } from "@carryall/contracts/errors";
import { Clock, Effect, Layer, Match } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiBuilder, HttpApiTest } from "effect/http-api";

import { Carryall } from "../api.ts";
import { dayMillis } from "../view/days.ts";
import { newestVersion } from "../view/files.ts";

interface Reserved {
  readonly addedBy: Sender;
  readonly fileName: string;
  readonly folder?: boolean;
  readonly kept: boolean;
  readonly kind: ItemKind;
  readonly mediaType: string;
  readonly size: number;
  readonly target: UploadTarget;
  offset: number;
}

const lifetime = 14 * dayMillis;

export class MemoryServer {
  readonly from: string;
  readonly uploads = new Map<string, Reserved>();
  answers: ((words: string) => readonly SearchHit[]) | null = null;
  items: readonly Item[] = [];
  lateness: Effect.Effect<void> = Effect.void;
  stalled = false;
  stalledList = false;
  lists = 0;
  refusing: string | null = null;
  revision = 1;
  searches: string[] = [];
  #lastId = 0;

  constructor(from: string) {
    this.from = from;
  }

  readonly change = (items: readonly Item[]): void => {
    this.items = items;
    this.revision += 1;
  };

  readonly #nextId = (): string => {
    this.#lastId += 1;

    return `new${this.#lastId}`;
  };

  readonly #find = (id: ItemId): Effect.Effect<Item, NotFound> => {
    const item = this.items.find((each) => each.id === id);

    return item
      ? Effect.succeed(item)
      : Effect.fail(new NotFound({ what: "item" }));
  };

  readonly #reserved = (id: string): Effect.Effect<Reserved, NotFound> => {
    const upload = this.uploads.get(id);

    return upload
      ? Effect.succeed(upload)
      : Effect.fail(new NotFound({ what: "upload" }));
  };

  readonly #replace = (item: Item): Item => {
    this.change([item, ...this.items.filter(({ id }) => id !== item.id)]);

    return item;
  };

  readonly #add = (
    details: Reserved,
    now: number,
    url: string | null
  ): Item => {
    const existing = Match.value(details.target).pipe(
      Match.tag("Item", ({ id }) => this.items.find((each) => each.id === id)),
      Match.orElse(() => null)
    );

    const number = existing ? newestVersion(existing).number + 1 : 1;
    const kept = existing?.kept ?? details.kept;
    this.#lastId += 1;

    const version = new Version({
      addedBy: details.addedBy,
      createdAt: now,
      expiresAt: kept ? null : now + lifetime,
      fileName: details.fileName,
      folder: details.folder === true,
      from: this.from,
      mediaType: details.mediaType,
      number,
      pageCount: null,
      seconds: null,
      sha256: Sha256.make(
        this.#lastId.toString(16).padStart(16, "0").repeat(4)
      ),
      size: details.size,
      thumbnail: "none",
    });

    return this.#replace(
      new Item({
        alias: existing?.alias ?? null,
        createdAt: existing?.createdAt ?? now,
        id: existing?.id ?? ItemId.make(this.#nextId()),
        kept,
        kind: details.kind,
        name: details.fileName,
        updatedAt: now,
        url,
        versions: [version, ...(existing?.versions ?? [])],
      })
    );
  };

  readonly #itemHandlers = HttpApiBuilder.group(
    CarryallApi,
    "items",
    (handlers) =>
      handlers
        .handle("list", ({ query }) => {
          this.lists += 1;

          if (this.stalledList) {
            return Effect.never;
          }

          return this.refusing === null
            ? Effect.succeed(
                new ItemList({
                  items: query.since === this.revision ? null : this.items,
                  revision: this.revision,
                })
              )
            : Effect.fail(new Refused({ reason: this.refusing }));
        })
        .handle("contents", ({ params }) =>
          this.#find(params.id).pipe(
            Effect.map(() => new ArchiveContents({ entries: [], total: 0 }))
          )
        )
        .handle("foundText", ({ params, query }) =>
          this.#find(params.id).pipe(
            Effect.map(
              () =>
                new FoundText({
                  after: "",
                  before: "",
                  hit: query.q,
                  partial: false,
                })
            )
          )
        )
        .handle("get", ({ params }) => this.#find(params.id))
        .handle("update", ({ params, payload }) =>
          Effect.gen({ self: this }, function* update() {
            if (this.stalled) {
              return yield* Effect.never;
            }

            const { ...item } = yield* this.#find(params.id);
            const now = yield* Clock.currentTimeMillis;
            const kept = payload.kept ?? item.kept;
            const [first, ...rest] = item.versions;

            const renew = ({ ...version }: Version) =>
              new Version({
                ...version,
                expiresAt: kept ? null : now + lifetime,
              });

            return this.#replace(
              new Item({
                ...item,
                kept,
                versions: [renew(first), ...rest.map(renew)],
              })
            );
          })
        )
        .handle("remove", ({ params }) =>
          this.#find(params.id).pipe(
            Effect.andThen(({ id }) =>
              Effect.sync(() => {
                this.change(this.items.filter((item) => item.id !== id));
              })
            )
          )
        )
        .handle("removeVersion", ({ params }) =>
          this.#find(params.id).pipe(
            Effect.andThen(({ ...item }) =>
              Effect.sync(() => {
                const [first, ...rest] = item.versions.filter(
                  ({ number }) => number !== params.number
                );

                if (first) {
                  this.#replace(
                    new Item({ ...item, versions: [first, ...rest] })
                  );
                } else {
                  this.change(this.items.filter(({ id }) => id !== item.id));
                }
              })
            )
          )
        )
        .handle("addLink", ({ payload }) =>
          Clock.currentTimeMillis.pipe(
            Effect.map((now) =>
              this.#add(
                {
                  addedBy: payload.addedBy,
                  fileName: payload.url.replace(/^https?:\/\//u, ""),
                  kept: payload.kept,
                  kind: "link",
                  mediaType: "text/uri-list",
                  offset: 0,
                  size: payload.url.length,
                  target: UploadTarget.members[0].make({}),
                },
                now,
                payload.url
              )
            ),
            Effect.tap(() => this.lateness)
          )
        )
  );

  readonly #uploadHandlers = HttpApiBuilder.group(
    CarryallApi,
    "uploads",
    (handlers) =>
      handlers
        .handle("create", ({ payload }) =>
          Effect.sync(() => {
            const id = UploadId.make(this.#nextId());
            this.uploads.set(id, { ...payload, offset: 0 });

            return new Upload({ id, offset: 0, size: payload.size });
          })
        )
        .handle("get", ({ params }) =>
          this.#reserved(params.id).pipe(
            Effect.map(
              ({ offset, size }) => new Upload({ id: params.id, offset, size })
            )
          )
        )
        .handle("finish", ({ params }) =>
          Effect.gen({ self: this }, function* finish() {
            const upload = yield* this.#reserved(params.id);
            const now = yield* Clock.currentTimeMillis;
            this.uploads.delete(params.id);

            const item = this.#add(upload, now, null);
            const [version, previous = null] = item.versions;
            yield* this.lateness;

            return new Uploaded({
              item,
              outcome: previous === null ? "created" : "added",
              previous,
              version,
            });
          })
        )
        .handle("cancel", ({ params }) =>
          Effect.sync(() => {
            this.uploads.delete(params.id);
          })
        )
  );

  readonly #systemHandlers = HttpApiBuilder.group(
    CarryallApi,
    "system",
    (handlers) =>
      handlers
        .handle("status", () =>
          Effect.succeed(
            new Status({
              acceptingUploads: true,
              device: this.from,
              deviceKinds: { jacurutu: "laptop" },
              freeBytes: 1e12,
              version: "memory",
            })
          )
        )
        .handle("search", ({ query }) =>
          Effect.sync(() => {
            this.searches.push(query.q);

            return this.answers?.(query.q) ?? [];
          })
        )
  );

  get handlers() {
    return Layer.mergeAll(
      this.#itemHandlers,
      this.#uploadHandlers,
      this.#systemHandlers
    );
  }

  get client(): Layer.Layer<Carryall> {
    return Layer.effect(
      Carryall,
      HttpApiTest.groups(CarryallApi, ["items", "uploads", "system"])
    ).pipe(
      Layer.provide(this.handlers),
      Layer.provide(HttpServer.layerServices)
    );
  }
}
