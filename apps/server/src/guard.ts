import { Refused } from "@carryall/contracts/errors";
import { writeHeader } from "@carryall/contracts/routes";
import { ByteSize, Context, Effect, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Callers } from "./callers.ts";
import { Settings } from "./settings.ts";

export class Caller extends Context.Service<Caller, string>()(
  "@carryall/server/guard/Caller"
) {}

const readingMethods: ReadonlySet<string> = new Set(["GET", "HEAD"]);

const otherSites: ReadonlySet<string | undefined> = new Set([
  "cross-site",
  "same-site",
]);

const respondRefused = HttpServerResponse.schemaJson(Refused);

export const Guard = HttpRouter.middleware<{ provides: Caller }>()(
  Effect.gen(function* makeGuard() {
    const callers = yield* Callers;
    const settings = yield* Settings;
    const hosts = new Set(settings.hosts.map((host) => host.toLowerCase()));

    const admit = Effect.gen(function* admit() {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { headers } = request;
      const host = URL.parse(`http://${headers.host ?? ""}`)?.hostname;

      if (host === undefined || !hosts.has(host)) {
        return yield* new Refused({ reason: "Unknown host name." });
      }

      const device = yield* callers.identify(
        Option.getOrElse(request.remoteAddress, () => ""),
        headers["x-forwarded-for"]
      );

      if (
        !readingMethods.has(request.method) &&
        (headers[writeHeader] === undefined ||
          otherSites.has(headers["sec-fetch-site"]))
      ) {
        return yield* new Refused({
          reason: "Changes can't come from another website.",
        });
      }

      return device;
    });

    return (route) =>
      Effect.matchEffect(admit, {
        onFailure: (refused) =>
          respondRefused(refused, { status: 403 }).pipe(Effect.orDie),
        onSuccess: (device) =>
          route.pipe(
            Effect.provideService(Caller, device),
            Effect.provideService(
              HttpServerRequest.MaxBodySize,
              ByteSize.mebibytes(1)
            ),
            Effect.tapDefect((defect) =>
              Effect.logError("Request failed", defect)
            )
          ),
      });
  }),
  { global: true }
);
