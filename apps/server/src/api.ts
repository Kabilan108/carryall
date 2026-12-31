import { CarryallApi, ItemList } from "@carryall/contracts/api";
import { Status } from "@carryall/contracts/domain";
import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { version } from "../package.json";
import { Blobs } from "./blobs.ts";
import { Caller } from "./guard.ts";
import { Items } from "./items.ts";
import { Search } from "./search.ts";
import { Settings } from "./settings.ts";
import { Uploads } from "./uploads.ts";

const ItemHandlers = HttpApiBuilder.group(
  CarryallApi,
  "items",
  Effect.fnUntraced(function* handleItems(handlers) {
    const items = yield* Items;
    const uploads = yield* Uploads;

    return handlers.handleAll({
      addLink: Effect.fnUntraced(function* addLink({ payload }) {
        return yield* uploads.addLink(payload, yield* Caller);
      }),
      get: ({ params }) => items.get(params.id),
      list: Effect.fnUntraced(function* list({ query }) {
        const revision = yield* items.revision;

        return new ItemList({
          items: query.since === revision ? null : yield* items.all,
          revision,
        });
      }),
      remove: ({ params }) => items.remove(params.id),
      removeVersion: ({ params }) =>
        items.removeVersion(params.id, params.number),
      update: ({ params, payload }) => items.update(params.id, payload),
    });
  })
);

const UploadHandlers = HttpApiBuilder.group(
  CarryallApi,
  "uploads",
  Effect.fnUntraced(function* handleUploads(handlers) {
    const uploads = yield* Uploads;

    return handlers.handleAll({
      cancel: ({ params }) => uploads.cancel(params.id),
      create: Effect.fnUntraced(function* create({ payload }) {
        return yield* uploads.create(payload, yield* Caller);
      }),
      finish: ({ params, payload }) =>
        uploads.finish(params.id, payload.sha256),
      get: ({ params }) => uploads.get(params.id),
    });
  })
);

const SystemHandlers = HttpApiBuilder.group(
  CarryallApi,
  "system",
  Effect.fnUntraced(function* handleSystem(handlers) {
    const blobs = yield* Blobs;
    const search = yield* Search;
    const { minFreeBytes } = yield* Settings;

    return handlers.handleAll({
      search: ({ query }) => search.find(query.q),
      status: Effect.fnUntraced(function* status() {
        const freeBytes = yield* blobs.freeBytes;

        return new Status({
          acceptingUploads: freeBytes > minFreeBytes,
          device: yield* Caller,
          freeBytes,
          version,
        });
      }),
    });
  })
);

export const Api = HttpApiBuilder.layer(CarryallApi).pipe(
  Layer.provide([ItemHandlers, UploadHandlers, SystemHandlers])
);
