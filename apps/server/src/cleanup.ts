import { Effect, Layer, Schedule } from "effect";

import { Items } from "./items.ts";
import { Uploads } from "./uploads.ts";

export const Cleanup = Layer.effectDiscard(
  Effect.gen(function* startCleanup() {
    const items = yield* Items;
    const uploads = yield* Uploads;

    yield* uploads.removeStrays;
    yield* items.removeUnusedBlobs;

    const clean = items.removeExpired.pipe(
      Effect.andThen(uploads.removeAbandoned)
    );

    yield* clean;

    yield* clean.pipe(
      Effect.catchCause((cause) => Effect.logError("Cleanup failed", cause)),
      Effect.schedule(Schedule.spaced("1 hour")),
      Effect.forkScoped
    );
  })
);
