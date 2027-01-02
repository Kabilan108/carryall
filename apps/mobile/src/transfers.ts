import { TransferFailed } from "@carryall/client/uploader";
import { Deferred, Effect, Schema } from "effect";
import type { EventSubscription } from "expo";
import { requireNativeModule } from "expo";
import { AppRegistry } from "react-native";

import { Job, runTransfer, transferProblem } from "./job.ts";
import { clientLayer } from "./platform.ts";

declare const process: {
  readonly env: { readonly EXPO_PUBLIC_CARRYALL_URL?: string };
};

const originSchema = Schema.String.check(
  Schema.isPattern(/^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/u)
);

export const origin = Schema.decodeUnknownSync(originSchema)(
  process.env.EXPO_PUBLIC_CARRYALL_URL
);

export const Progress = Schema.Struct({
  attempt: Schema.NonEmptyString,
  sent: Schema.Int,
});

interface Events {
  onChange: () => void;
  onProgress: (event: typeof Progress.Type) => void;
}

interface Transfers {
  readonly addListener: <E extends keyof Events>(
    name: E,
    listener: Events[E]
  ) => EventSubscription;
  readonly ready: (server: string) => void;
  readonly list: () => Promise<readonly Job[]>;
  readonly importFiles: (uris: string[]) => Promise<boolean>;
  readonly enqueue: (ids: string[], options: string) => Promise<void>;
  readonly discard: (batch: string) => Promise<void>;
  readonly returnToSender: (batch: string) => Promise<void>;
  readonly reserving: (attempt: string) => Promise<void>;
  readonly started: (attempt: string, uploadId: string) => Promise<void>;
  readonly sendRange: (
    attempt: string,
    url: string,
    start: number,
    end: number
  ) => Promise<number>;
  readonly complete: (attempt: string) => Promise<void>;
  readonly fail: (attempt: string, problem: string) => Promise<void>;
  readonly cancel: (id: string) => Promise<void>;
  readonly recover: () => Promise<void>;
}

export const transfers = requireNativeModule<Transfers>("CarryallTransfers");

export const listJobs = Effect.promise(() => transfers.list()).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Job)))
);

const task = Schema.decodeUnknownSync(
  Schema.Struct({ attempt: Schema.NonEmptyString })
);

const layer = clientLayer(origin);

const perform = Effect.fn("mobile.perform")(function* perform(
  job: Job,
  attempt: string,
  reserved: Deferred.Deferred<string>
) {
  if (job.kind !== "link") {
    yield* Effect.promise(() => transfers.reserving(attempt));
  }

  yield* runTransfer({
    job,
    origin,
    started: (uploadId) =>
      Effect.promise(() => transfers.started(attempt, uploadId)).pipe(
        Effect.tap(() => Deferred.succeed(reserved, uploadId))
      ),
    send: ({ path, start, end }) =>
      Effect.tryPromise({
        try: () => transfers.sendRange(attempt, origin + path, start, end),
        catch: (cause) => new TransferFailed({ cause }),
      }).pipe(
        Effect.flatMap((status) =>
          status >= 200 && status < 300
            ? Effect.void
            : Effect.fail(new TransferFailed({ cause: status, status }))
        )
      ),
  });
  yield* Effect.promise(() => transfers.complete(attempt));
});

const active = (attempt: string) =>
  listJobs.pipe(
    Effect.map((rows) =>
      rows.find((row) => row.attempt === attempt && row.state === "sending")
    )
  );

const stopped = (job: Job) =>
  Effect.callback<boolean, Schema.SchemaError>((resume) => {
    const check = () => {
      Effect.runFork(
        listJobs.pipe(
          Effect.match({
            onFailure: (error) => {
              resume(Effect.fail(error));
            },
            onSuccess: (rows) => {
              const current = rows.find((row) => row.id === job.id);

              if (current === undefined || current.attempt !== job.attempt) {
                resume(Effect.succeed(current === undefined));
              }
            },
          })
        )
      );
    };

    const subscription = transfers.addListener("onChange", check);
    check();

    return Effect.sync(() => {
      subscription.remove();
    });
  });

const execute = Effect.fn("mobile.execute")(function* execute(attempt: string) {
  const job = yield* active(attempt);

  if (job !== undefined) {
    const reserved = yield* Deferred.make<string>();

    const stop = stopped(job).pipe(
      Effect.flatMap((removed) =>
        removed && job.kind !== "link"
          ? Deferred.await(reserved).pipe(
              Effect.timeoutOption("5 seconds"),
              Effect.asVoid
            )
          : Effect.void
      )
    );

    yield* Effect.raceFirst(perform(job, attempt, reserved), stop);
  }
}, Effect.provide(layer));

AppRegistry.registerHeadlessTask("CarryallUpload", () => (data) => {
  const { attempt } = task(data);

  return Effect.runPromise(
    execute(attempt).pipe(
      Effect.mapError(transferProblem),
      Effect.matchEffect({
        onSuccess: () => Effect.void,
        onFailure: (message) =>
          Effect.promise(() => transfers.fail(attempt, message)),
      }),
      Effect.catchCause(() =>
        Effect.promise(() =>
          transfers.fail(attempt, "Couldn’t finish this transfer. Try again.")
        )
      )
    )
  );
});

transfers.ready(origin);

export const cancel = (job: Job) =>
  Effect.promise(() => transfers.cancel(job.id));
