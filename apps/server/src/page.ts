import { Effect, Layer, Option } from "effect";
import {
  Headers,
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http";

import { Settings } from "./settings.ts";

const securityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self' data:",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const withPageHeaders = HttpServerResponse.setHeaders({
  "content-security-policy": securityPolicy,
  "cross-origin-opener-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
});

const serve = (root: string, cacheControl: string) =>
  HttpStaticServer.make({ cacheControl, root }).pipe(
    Effect.map((files) =>
      files.pipe(
        Effect.map(withPageHeaders),
        Effect.catch(HttpServerRespondable.toResponse)
      )
    )
  );

export const Page = Layer.unwrap(
  Effect.gen(function* choosePage() {
    const { webDir } = yield* Settings;

    if (Option.isNone(webDir)) {
      return Layer.empty;
    }

    const root = webDir.value;

    return HttpRouter.use(
      Effect.fnUntraced(function* addPage(router) {
        const files = yield* serve(root, "no-cache");

        const assets = yield* serve(
          root,
          "private, max-age=31536000, immutable"
        );

        const current = (
          request: HttpServerRequest.HttpServerRequest,
          url: string
        ) =>
          files.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              request.modify({
                headers: Headers.removeMany(request.headers, [
                  "if-modified-since",
                  "if-none-match",
                ]),
                url,
              })
            )
          );

        yield* router.add("GET", "/assets/*", assets);
        yield* router.add("GET", "/*", (request) =>
          current(request, request.url)
        );

        yield* router.add("GET", "/i/*", (request) =>
          current(request, "/index.html")
        );
      })
    );
  })
);
