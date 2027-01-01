import type { CarryallApi } from "@carryall/contracts/api";
import type {
  Sha256,
  Upload,
  Uploaded,
  UploadId,
} from "@carryall/contracts/domain";
import { UploadIncomplete } from "@carryall/contracts/errors";
import { uploadContentPath } from "@carryall/contracts/routes";
import { Duration, Effect, Predicate, Schedule, Schema } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import type { HttpApiClient } from "effect/http-api";

import { Carryall } from "./api.ts";

export class TransferFailed extends Schema.TaggedError<TransferFailed>()(
  "TransferFailed",
  { cause: Schema.Defect(), status: Schema.optionalKey(Schema.Int) }
) {}

export interface SendRequest {
  readonly path: string;
  readonly start: number;
  readonly end: number;
  readonly onProgress: (sent: number) => void;
}

export type SendRange = (
  request: SendRequest
) => Effect.Effect<void, TransferFailed>;

export type CreateUpload = Parameters<
  HttpApiClient.ForApi<typeof CarryallApi>["uploads"]["create"]
>[0]["payload"];

export interface UploadOptions {
  readonly payload: CreateUpload;
  readonly send: SendRange;
  readonly chunkBytes?: number;
  readonly sha256: Effect.Effect<Sha256 | null>;
  readonly resume: UploadId | null;
  readonly onStarted: (id: UploadId) => Effect.Effect<void>;
  readonly onProgress: (sent: number) => void;
}

export const chunkBytes = 64 * 1024 * 1024;

const startRetries = 2;

const retriesWithoutProgress = 6;

const delayAfter = (failures: number) =>
  Duration.millis(500 * 2 ** (failures - 1));

const temporaryStatuses: ReadonlySet<number> = new Set([408, 409, 429]);

const driveFullStatus = 507;

const isTemporaryStatus = (status: number) =>
  temporaryStatuses.has(status) ||
  (status >= 500 && status !== driveFullStatus);

const wasCutOff = ({ reason }: HttpClientError.HttpClientError) =>
  Predicate.isTagged(reason, "DecodeError") &&
  reason.cause !== undefined &&
  !(reason.cause instanceof SyntaxError);

type UploadError =
  | Effect.Error<
      ReturnType<
        HttpApiClient.ForApi<typeof CarryallApi>["uploads"][
          | "create"
          | "finish"
          | "get"]
      >
    >
  | TransferFailed;

const isTemporary = (error: UploadError): boolean => {
  if (Schema.is(TransferFailed)(error)) {
    return error.status === undefined || isTemporaryStatus(error.status);
  }

  if (HttpClientError.isHttpClientError(error)) {
    return error.response === undefined
      ? HttpClient.isTransientError(error)
      : isTemporaryStatus(error.response.status) || wasCutOff(error);
  }

  return Schema.is(UploadIncomplete)(error);
};

export const upload = Effect.fn("upload")(function* upload(
  options: UploadOptions
) {
  const { uploads } = yield* Carryall;
  const { size } = options.payload;
  const create = uploads.create({ payload: options.payload });

  const resumeOrCreate = (id: UploadId) =>
    uploads.get({ params: { id } }).pipe(
      Effect.filterOrElse(
        (found) => found.size === size,
        () => create
      ),
      Effect.catchTag("NotFound", () => create)
    );

  const begun = yield* (
    options.resume === null ? create : resumeOrCreate(options.resume)
  ).pipe(
    Effect.retry({
      schedule: Schedule.exponential("500 millis"),
      times: startRetries,
      while: isTemporary,
    })
  );

  const { id } = begun;
  yield* options.onStarted(id);

  const sha256 = yield* Effect.cached(options.sha256);
  let known: Upload | null = begun;
  let stored = -1;
  let failures = 0;

  const reached = (offset: number) => {
    if (offset > stored) {
      stored = offset;
      failures = 0;
    }

    options.onProgress(offset);
  };

  const sendRestAndFinish = Effect.gen(function* sendRestAndFinish() {
    let { offset } = known ?? (yield* uploads.get({ params: { id } }));
    known = null;
    reached(offset);

    while (offset < size) {
      const start = offset;
      const end = Math.min(start + (options.chunkBytes ?? chunkBytes), size);

      yield* options.send({
        end,
        onProgress: (sent) => {
          options.onProgress(start + sent);
        },
        path: uploadContentPath(id, start),
        start,
      });

      offset = end;
      reached(offset);
    }

    const uploaded: Uploaded = yield* uploads.finish({
      params: { id },
      payload: { sha256: yield* sha256 },
    });

    return uploaded;
  });

  return yield* sendRestAndFinish.pipe(
    Effect.retry({
      schedule: Schedule.forever.pipe(
        Schedule.addDelay(() => Effect.sync(() => delayAfter(failures)))
      ),
      while: (error) => {
        failures += 1;

        return isTemporary(error) && failures <= retriesWithoutProgress;
      },
    })
  );
});
