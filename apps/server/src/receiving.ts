import { UploadId, Upload } from "@carryall/contracts/domain";
import { NotFound, OffsetMismatch, Refused } from "@carryall/contracts/errors";
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Uploads } from "./uploads.ts";

const ContentParams = Schema.Struct({
  id: UploadId,
  offset: Schema.FiniteFromString,
});

const respondUpload = HttpServerResponse.schemaJson(Upload);

const respondNotFound = HttpServerResponse.schemaJson(NotFound);

const respondMismatch = HttpServerResponse.schemaJson(OffsetMismatch);

const respondRefused = HttpServerResponse.schemaJson(Refused);

export const Receiving = HttpRouter.use(
  Effect.fnUntraced(function* addReceiving(router) {
    const uploads = yield* Uploads;

    yield* router.add(
      "PATCH",
      "/api/uploads/:id/content",
      Effect.gen(function* receiveContent() {
        const { id, offset } = yield* HttpRouter.schemaParams(ContentParams);
        const incoming = yield* HttpServerRequest.HttpServerRequest;
        const request = yield* HttpServerRequest.toWeb(incoming);

        return yield* respondUpload(yield* uploads.append(id, offset, request));
      }).pipe(
        Effect.catchTags({
          NotFound: (error) => respondNotFound(error, { status: 404 }),
          OffsetMismatch: (error) => respondMismatch(error, { status: 409 }),
          Refused: (error) => respondRefused(error, { status: 403 }),
          SchemaError: () =>
            Effect.succeed(HttpServerResponse.empty({ status: 400 })),
        })
      )
    );
  })
);
