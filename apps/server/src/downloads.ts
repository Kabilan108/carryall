import { Alias, ItemId } from "@carryall/contracts/domain";
import { NotFound, Refused } from "@carryall/contracts/errors";
import { hashPrefixLength } from "@carryall/contracts/routes";
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Blobs } from "./blobs.ts";
import { Items } from "./items.ts";
import type { StoredFile } from "./items.ts";
import { parseRange } from "./range.ts";

const inlineTypes =
  /^(?!.*\+xml$)(?:image\/|audio\/|video\/|application\/pdf$|text\/plain$)/u;

const playableTypes = /^(?:audio|video)\/(?!.*\+xml$)/u;

const codeDestinations: ReadonlySet<string | undefined> = new Set([
  "script",
  "serviceworker",
  "sharedworker",
  "style",
  "worker",
]);

const policyWith = (sandbox: string): string =>
  `${sandbox}; default-src 'none'; frame-ancestors 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'`;

export const safetyHeaders = {
  "content-security-policy": policyWith("sandbox"),
  "cross-origin-resource-policy": "same-origin",
  vary: "sec-fetch-dest",
  "x-content-type-options": "nosniff",
};

export const immutable = "private, max-age=31536000, immutable";

const disposition = (file: StoredFile, name: string): string => {
  const kind = inlineTypes.test(file.mediaType) ? "inline" : "attachment";
  const plain = name.replaceAll(/[^\w .-]/gu, "_");

  const exact = encodeURIComponent(name).replaceAll(
    /['()*]/gu,
    (character) => `%${character.codePointAt(0)?.toString(16)}`
  );

  return `${kind}; filename="${plain}"; filename*=UTF-8''${exact}`;
};

const FileParams = Schema.Struct({
  hash: Schema.String.check(
    Schema.isPattern(new RegExp(`^[0-9a-f]{${hashPrefixLength},64}$`, "u"))
  ),
  name: Schema.String,
});

const AliasParams = Schema.Struct({ alias: Alias });

const ItemParams = Schema.Struct({ id: ItemId });

const respondNotFound = HttpServerResponse.schemaJson(NotFound);

const respondRefused = HttpServerResponse.schemaJson(Refused);

export const asFile = Effect.fnUntraced(
  function* asFile<A, R>(
    response: Effect.Effect<A, NotFound | Schema.SchemaError, R>
  ) {
    const { headers } = yield* HttpServerRequest.HttpServerRequest;

    return codeDestinations.has(headers["sec-fetch-dest"])
      ? yield* new Refused({ reason: "Files can't be loaded as code." })
      : yield* response;
  },
  Effect.catchTags({
    NotFound: (error) =>
      respondNotFound(error, { status: 404 }).pipe(Effect.orDie),
    Refused: (error) =>
      respondRefused(error, {
        headers: { vary: safetyHeaders.vary },
        status: 403,
      }).pipe(Effect.orDie),
    SchemaError: () =>
      Effect.succeed(HttpServerResponse.empty({ status: 404 })),
  })
);

export const Downloads = HttpRouter.use(
  Effect.fnUntraced(function* addDownloads(router) {
    const items = yield* Items;
    const blobs = yield* Blobs;

    const send = Effect.fnUntraced(function* send(
      file: StoredFile,
      name: string,
      cacheControl: string
    ) {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const etag = `"${file.sha256}"`;

      const headers = {
        ...safetyHeaders,
        "accept-ranges": "bytes",
        "cache-control": cacheControl,
        "content-disposition": disposition(file, name),
        "content-security-policy": policyWith(
          playableTypes.test(file.mediaType)
            ? "sandbox allow-same-origin"
            : "sandbox"
        ),
        "content-type":
          file.mediaType === "text/plain"
            ? "text/plain; charset=utf-8"
            : file.mediaType,
        etag,
      };

      const known = request.headers["if-none-match"];

      if (known?.split(",").some((tag) => tag.trim() === etag) === true) {
        return HttpServerResponse.empty({ headers, status: 304 });
      }

      const wanted = request.headers.range;
      const condition = request.headers["if-range"];

      const range =
        wanted === undefined ||
        request.method === "HEAD" ||
        (condition !== undefined && condition !== etag)
          ? "whole"
          : parseRange(wanted, file.size);

      const contents = Bun.file(blobs.blobPath(file.sha256));

      if (range === "unsatisfiable") {
        return HttpServerResponse.empty({
          headers: { ...headers, "content-range": `bytes */${file.size}` },
          status: 416,
        });
      }

      if (range === "whole") {
        return HttpServerResponse.raw(
          wanted === undefined ? contents : contents.stream(),
          { headers: { ...headers, "content-length": `${file.size}` } }
        );
      }

      const { end, start } = range;

      return HttpServerResponse.raw(contents.slice(start, end), {
        headers: {
          ...headers,
          "content-length": `${end - start}`,
          "content-range": `bytes ${start}-${end - 1}/${file.size}`,
        },
        status: 206,
      });
    });

    yield* router.add(
      "GET",
      "/f/:hash/:name",
      Effect.gen(function* fixedFile() {
        const { hash, name } = yield* HttpRouter.schemaPathParams(FileParams);
        const file = yield* items.findFile(hash, name);

        return yield* send(file, name, immutable);
      }).pipe(asFile)
    );

    yield* router.add(
      "GET",
      "/:alias/latest",
      Effect.gen(function* latestFile() {
        const { alias } = yield* HttpRouter.schemaPathParams(AliasParams);
        const file = yield* items.newestFileWithAlias(alias);

        return yield* send(file, file.fileName, "no-store");
      }).pipe(asFile)
    );

    yield* router.add(
      "GET",
      "/i/:id/latest",
      Effect.gen(function* latestFileOfItem() {
        const { id } = yield* HttpRouter.schemaPathParams(ItemParams);
        const file = yield* items.newestFile(id);

        return yield* send(file, file.fileName, "no-store");
      }).pipe(asFile)
    );
  })
);
