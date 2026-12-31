import { ItemId } from "@carryall/contracts/domain";
import { NotFound } from "@carryall/contracts/errors";
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { immutable, orMissing, safetyHeaders } from "./downloads.ts";
import { Items } from "./items.ts";
import { Processing } from "./processing/processing.ts";

const ThumbnailParams = Schema.Struct({
  id: ItemId,
  number: Schema.FiniteFromString,
});

const PageParams = Schema.Struct({
  ...ThumbnailParams.fields,
  page: Schema.FiniteFromString,
});

const sendPicture = (file: string) =>
  HttpServerResponse.raw(Bun.file(file), {
    headers: {
      ...safetyHeaders,
      "cache-control": immutable,
      "content-type": "image/webp",
    },
  });

export const Previews = HttpRouter.use(
  Effect.fnUntraced(function* addPreviews(router) {
    const items = yield* Items;
    const processing = yield* Processing;

    const contentsOf = Effect.fnUntraced(function* contentsOf({
      id,
      number,
    }: typeof ThumbnailParams.Type) {
      const { versions } = yield* items.get(id);
      const version = versions.find((candidate) => candidate.number === number);

      return version?.sha256 ?? (yield* new NotFound({ what: "version" }));
    });

    yield* router.add(
      "GET",
      "/api/items/:id/versions/:number/thumbnail",
      Effect.gen(function* thumbnail() {
        const params = yield* HttpRouter.schemaPathParams(ThumbnailParams);
        const sha256 = yield* contentsOf(params);

        return sendPicture(yield* processing.thumbnail(sha256));
      }).pipe(orMissing)
    );

    yield* router.add(
      "GET",
      "/api/items/:id/versions/:number/pages/:page",
      Effect.gen(function* page() {
        const params = yield* HttpRouter.schemaPathParams(PageParams);
        const sha256 = yield* contentsOf(params);

        return sendPicture(yield* processing.page(sha256, params.page));
      }).pipe(orMissing)
    );
  })
);
