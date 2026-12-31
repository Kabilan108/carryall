import { NotFound } from "@carryall/contracts/errors";
import {
  Context,
  Effect,
  FileSystem,
  Latch,
  Layer,
  Path,
  Schedule,
  Semaphore,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";

import { Blobs } from "../blobs.ts";
import { Settings } from "../settings.ts";
import { pageFile, renderPage, thumbnailFile } from "./pictures.ts";
import { steps } from "./steps.ts";

const workers = 2;

const mostAttempts = 3;

const make = Effect.gen(function* make() {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { blobPath } = yield* Blobs;
  const { data } = yield* Settings;
  const added = yield* Latch.make();
  const rendering = yield* Semaphore.make(workers);

  const tools = yield* Effect.context<
    ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
  >();

  const temporary = path.join(data, "derived", "temporary");

  const blobOf = (sha256: string) => ({
    folder: path.join(data, "derived", sha256),
    path: blobPath(sha256),
    sha256,
    temporary,
  });

  const removeUnused = Effect.fnUntraced(function* removeUnused(
    sha256: string
  ) {
    const used = yield* sql`SELECT 1 FROM blobs WHERE sha256 = ${sha256}`;

    if (used.length === 0) {
      yield* fs.remove(blobOf(sha256).folder, { force: true, recursive: true });
    }
  });

  const wake = Effect.forEach(
    steps,
    ({ name }) => sql`INSERT INTO steps (sha256, name, state, attempts)
      SELECT sha256, ${name}, 'waiting', 0 FROM blobs WHERE NOT EXISTS (
        SELECT 1 FROM steps WHERE steps.sha256 = blobs.sha256 AND name = ${name}
      ) ORDER BY rowid`,
    { discard: true }
  ).pipe(
    Effect.catchCause((cause) => Effect.logError("Queueing failed", cause)),
    Effect.andThen(added.open),
    Effect.asVoid,
    Effect.withSpan("Processing.wake")
  );

  const claim = Effect.gen(function* claim() {
    for (const step of steps) {
      const [row] = yield* sql<{ readonly sha256: string }>`UPDATE steps
        SET state = 'started', attempts = attempts + 1
        WHERE rowid = (
          SELECT rowid FROM steps WHERE state = 'waiting' AND name = ${step.name}
          ORDER BY rowid DESC LIMIT 1
        )
        RETURNING sha256`;

      if (row !== undefined) {
        return { blob: blobOf(row.sha256), step };
      }
    }

    return null;
  });

  const work = Effect.gen(function* work() {
    yield* added.close;
    const job = yield* claim;

    if (job === null) {
      return yield* added.await;
    }

    const { blob, step } = job;

    const state = yield* step
      .run(blob)
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(`No ${step.name} for ${blob.sha256}`, cause).pipe(
            Effect.as("failed" as const)
          )
        )
      );

    yield* Effect.gen(function* record() {
      const settled = yield* sql`UPDATE steps SET state = ${state}
        WHERE sha256 = ${blob.sha256} AND name = ${step.name}
        AND state = 'started' RETURNING 1`;

      if (settled.length > 0 && step.visibleOutcomes.includes(state)) {
        yield* sql`UPDATE revision SET value = value + 1`;
      }
    }).pipe(sql.withTransaction);

    return yield* removeUnused(blob.sha256);
  }).pipe(Effect.provideContext(tools));

  yield* fs.remove(temporary, { force: true, recursive: true });

  yield* sql`UPDATE steps
    SET state = iif(attempts < ${mostAttempts}, 'waiting', 'failed')
    WHERE state = 'started'`;

  const keepWorking = work.pipe(
    Effect.forever,
    Effect.tapCause((cause) => Effect.logError("Processing stopped", cause)),
    Effect.retry(Schedule.spaced("1 minute")),
    Effect.replicateEffect(workers, { concurrency: workers })
  );

  yield* wake.pipe(Effect.andThen(keepWorking), Effect.forkScoped);

  const existing = (file: string, what: string) =>
    fs.exists(file).pipe(
      Effect.orDie,
      Effect.filterOrFail(
        (exists) => exists,
        () => new NotFound({ what })
      ),
      Effect.as(file)
    );

  const thumbnail = Effect.fn("Processing.thumbnail")((sha256: string) =>
    existing(path.join(blobOf(sha256).folder, thumbnailFile), "thumbnail")
  );

  const page = Effect.fn("Processing.page")(function* page(
    sha256: string,
    number: number
  ) {
    const blob = blobOf(sha256);
    const file = path.join(blob.folder, pageFile(number));

    const pages = yield* sql`SELECT 1 FROM blobs WHERE sha256 = ${sha256}
      AND ${number} BETWEEN 1 AND pageCount`.pipe(Effect.orDie);

    if (pages.length === 0 || !Number.isInteger(number)) {
      return yield* new NotFound({ what: "page" });
    }

    const render = fs.exists(file).pipe(
      Effect.flatMap((exists) =>
        exists ? Effect.void : renderPage(blob, number)
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning(`No page ${number} of ${sha256}`, cause)
      ),
      Effect.andThen(removeUnused(sha256)),
      Effect.orDie,
      Effect.provideContext(tools),
      rendering.withPermits(1)
    );

    return yield* existing(file, "page").pipe(
      Effect.catchTag("NotFound", () =>
        render.pipe(Effect.andThen(existing(file, "page")))
      )
    );
  });

  return { page, thumbnail, wake };
});

export class Processing extends Context.Service<
  Processing,
  Effect.Success<typeof make>
>()("@carryall/server/processing/processing") {
  static readonly layer = Layer.effect(Processing, make);
}
