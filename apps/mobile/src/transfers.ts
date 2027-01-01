import { Carryall } from "@carryall/client/api";
import { TransferFailed } from "@carryall/client/uploader";
import { failureText } from "@carryall/client/view/failures";
import { Effect, Option, Schema } from "effect";
import type { EventSubscription } from "expo";
import { requireNativeModule } from "expo";
import { AppRegistry } from "react-native";

import { Destination, Job, runTransfer } from "./job.ts";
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

export const Progress = Schema.Struct({ id: Schema.String, sent: Schema.Int });

interface Events {
  onChange: () => void;
  onProgress: (event: typeof Progress.Type) => void;
}

interface Transfers {
  readonly addListener: <E extends keyof Events>(
    name: E,
    listener: Events[E]
  ) => EventSubscription;
  readonly list: () => Promise<readonly Job[]>;
  readonly importFiles: (uris: string[]) => Promise<void>;
  readonly enqueue: (id: string, options: string) => Promise<void>;
  readonly started: (id: string, uploadId: string) => Promise<void>;
  readonly sendRange: (
    id: string,
    url: string,
    start: number,
    end: number
  ) => Promise<number>;
  readonly complete: (id: string) => Promise<void>;
  readonly fail: (id: string, problem: string) => Promise<void>;
  readonly cancel: (id: string) => Promise<void>;
  readonly recover: () => Promise<void>;
}

export const transfers = requireNativeModule<Transfers>("CarryallTransfers");

export const listJobs = Effect.promise(() => transfers.list()).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Job)))
);

const task = Schema.decodeUnknownSync(
  Schema.Struct({ id: Schema.NonEmptyString })
);

const layer = clientLayer(origin);

const perform = Effect.fn("mobile.perform")(function* perform(job: Job) {
  const { id } = job;
  yield* runTransfer({
    job,
    origin,
    started: (uploadId) =>
      Effect.promise(() => transfers.started(id, uploadId)),
    send: ({ path, start, end }) =>
      Effect.tryPromise({
        try: () => transfers.sendRange(id, origin + path, start, end),
        catch: (cause) => new TransferFailed({ cause }),
      }).pipe(
        Effect.flatMap((status) =>
          status >= 200 && status < 300
            ? Effect.void
            : Effect.fail(new TransferFailed({ cause: status, status }))
        )
      ),
  });
  yield* Effect.promise(() => transfers.complete(id));
});

const active = (id: string) =>
  listJobs.pipe(
    Effect.map((rows) =>
      rows.find((row) => row.id === id && row.state === "sending")
    )
  );

const stopped = (id: string) =>
  Effect.callback<undefined, Schema.SchemaError>((resume) => {
    const check = () => {
      Effect.runFork(
        active(id).pipe(
          Effect.match({
            onFailure: (error) => {
              resume(Effect.fail(error));
            },
            onSuccess: (job) => {
              if (job === undefined) {
                resume(Effect.undefined);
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

const execute = Effect.fn("mobile.execute")(function* execute(id: string) {
  const job = yield* active(id);

  if (job !== undefined) {
    yield* Effect.raceFirst(perform(job), stopped(id));
  }
}, Effect.provide(layer));

AppRegistry.registerHeadlessTask("CarryallUpload", () => (data) => {
  const { id } = task(data);

  return Effect.runPromise(
    execute(id).pipe(
      Effect.mapError(failureText),
      Effect.matchEffect({
        onSuccess: () => Effect.void,
        onFailure: (message) =>
          Effect.promise(() => transfers.fail(id, message)),
      }),
      Effect.catchCause(() =>
        Effect.promise(() =>
          transfers.fail(id, "Couldn’t finish this transfer. Try again.")
        )
      )
    )
  );
});

export const cancel = Effect.fn("mobile.cancel")(function* cancel(job: Job) {
  yield* Effect.promise(() => transfers.cancel(job.id));
  const id = job.uploadId;

  if (id !== undefined && job.options !== undefined) {
    const saved = Schema.decodeOption(Destination)(job.options);

    if (Option.isSome(saved) && saved.value.origin === origin) {
      const { uploads } = yield* Carryall;
      yield* uploads
        .cancel({ params: { id } })
        .pipe(Effect.timeout("5 seconds"), Effect.ignore);
    }
  }
}, Effect.provide(layer));
