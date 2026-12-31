import { BunHttpServer } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpRouter } from "effect/http";

import { Api } from "./api.ts";
import { Blobs } from "./blobs.ts";
import { Callers } from "./callers.ts";
import { Cleanup } from "./cleanup.ts";
import { Database } from "./database.ts";
import { Downloads } from "./downloads.ts";
import { Guard } from "./guard.ts";
import { Items } from "./items.ts";
import { Page } from "./page.ts";
import { Receiving } from "./receiving.ts";
import { Search } from "./search.ts";
import { Settings } from "./settings.ts";
import { Uploads } from "./uploads.ts";

const Listener = Layer.unwrap(
  Effect.gen(function* listen() {
    const { listen: hostname, port } = yield* Settings;

    return BunHttpServer.layer({
      gracefulShutdownTimeout: "5 seconds",
      hostname,
      idleTimeout: 0,
      maxRequestBodySize: Number.MAX_SAFE_INTEGER,
      port,
    });
  })
);

const Storage = Layer.mergeAll(Cleanup, Search.layer).pipe(
  Layer.provideMerge(Uploads.layer),
  Layer.provideMerge(Items.layer),
  Layer.provideMerge(Blobs.layer),
  Layer.provide(SecureRandom.layerWebCrypto)
);

const Routes = Layer.mergeAll(Api, Receiving, Downloads, Page).pipe(
  Layer.provide(Guard)
);

export const Server = HttpRouter.serve(Routes, {
  disableLogger: true,
  routerConfig: { maxParamLength: 4096 },
}).pipe(
  Layer.provide(Callers.layer),
  Layer.provide(Storage),
  Layer.provide(Database),
  Layer.provideMerge(Listener)
);
