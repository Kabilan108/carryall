import { CarryallApi, ItemList } from "@carryall/contracts/api";
import { Status } from "@carryall/contracts/domain";
import { NotFound } from "@carryall/contracts/errors";
import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { version } from "../package.json";
import { Callers } from "./callers.ts";
import { Caller } from "./guard.ts";
import { Items } from "./items.ts";
import { Processing } from "./processing/processing.ts";
import { Search } from "./processing/search.ts";
import { Uploads } from "./uploads.ts";

const ItemHandlers = HttpApiBuilder.group(
  CarryallApi,
  "items",
  Effect.fnUntraced(function* handleItems(handlers) {
    const items = yield* Items;
    const processing = yield* Processing;
    const search = yield* Search;
    const uploads = yield* Uploads;

    return handlers.handleAll({
      addLink: Effect.fnUntraced(function* addLink({ payload }) {
        return yield* uploads.addLink(payload, yield* Caller);
      }, Effect.ensuring(processing.wake)),
      contents: Effect.fnUntraced(function* contents({ params }) {
        const { versions } = yield* items.get(params.id);

        const found = versions.find(({ number }) => number === params.number);

        return found === undefined
          ? yield* new NotFound({ what: "version" })
          : yield* processing.contents(found.sha256);
      }),
      foundText: ({ params, query }) =>
        search.foundText(params.id, params.number, query.q),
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
    const processing = yield* Processing;
    const uploads = yield* Uploads;

    return handlers.handleAll({
      cancel: ({ params }) => uploads.cancel(params.id),
      create: Effect.fnUntraced(function* create({ payload }) {
        return yield* uploads.create(payload, yield* Caller);
      }),
      finish: ({ params, payload }) =>
        uploads
          .finish(params.id, payload.sha256)
          .pipe(Effect.ensuring(processing.wake)),
      get: ({ params }) => uploads.get(params.id),
    });
  })
);

const SystemHandlers = HttpApiBuilder.group(
  CarryallApi,
  "system",
  Effect.fnUntraced(function* handleSystem(handlers) {
    const callers = yield* Callers;
    const search = yield* Search;
    const uploads = yield* Uploads;

    return handlers.handleAll({
      search: ({ query }) => search.find(query.q),
      status: Effect.fnUntraced(function* status() {
        const { available, freeBytes } = yield* uploads.space;

        return new Status({
          acceptingUploads: available > 0,
          device: yield* Caller,
          deviceKinds: callers.kinds,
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
