import type { CarryallApi } from "@carryall/contracts/api";
import type { Item, Sha256, UploadId } from "@carryall/contracts/domain";
import { uploadContentPath } from "@carryall/contracts/routes";
import { Effect, Schedule, Schema } from "effect";
import type { HttpApiClient } from "effect/http-api";

import { Carryall } from "./api.ts";

export class TransferFailed extends Schema.TaggedError<TransferFailed>()(
  "TransferFailed",
  { cause: Schema.Defect() }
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
  readonly sha256: Effect.Effect<Sha256 | null>;
  readonly resume: UploadId | null;
  readonly onStarted: (id: UploadId) => void;
  readonly onProgress: (sent: number) => void;
}

export const chunkBytes = 64 * 1024 * 1024;

const retries = Schedule.exponential("500 millis").pipe(
  Schedule.upTo({ times: 6 })
);

export const upload = Effect.fn("upload")(function* upload(
  options: UploadOptions
) {
  const { uploads } = yield* Carryall;

  const { id } =
    options.resume === null
      ? yield* uploads.create({ payload: options.payload })
      : yield* uploads.get({ params: { id: options.resume } });

  options.onStarted(id);

  const sendRest = Effect.gen(function* sendRest() {
    let { offset } = yield* uploads.get({ params: { id } });

    while (offset < options.payload.size) {
      const start = offset;
      const end = Math.min(start + chunkBytes, options.payload.size);
      options.onProgress(start);

      yield* options.send({
        end,
        onProgress: (sent) => {
          options.onProgress(start + sent);
        },
        path: uploadContentPath(id, start),
        start,
      });

      offset = end;
    }
  });

  yield* sendRest.pipe(Effect.retry(retries));
  options.onProgress(options.payload.size);

  const sha256 = yield* options.sha256;

  const item: Item = yield* uploads.finish({
    params: { id },
    payload: { sha256 },
  });

  return item;
});
