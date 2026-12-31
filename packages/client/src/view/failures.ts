import type {
  AliasTaken,
  DriveFull,
  HashMismatch,
  NotFound,
  Refused,
  UploadIncomplete,
} from "@carryall/contracts/errors";
import type { Cause, Schema } from "effect";
import { Match } from "effect";
import type { HttpClientError } from "effect/http";

import type { TransferFailed } from "../uploader.ts";
import { sizeLabel } from "./sizes.ts";

export type Failure =
  | AliasTaken
  | Cause.TimeoutError
  | DriveFull
  | HashMismatch
  | HttpClientError.HttpClientError
  | NotFound
  | Refused
  | Schema.SchemaError
  | TransferFailed
  | UploadIncomplete;

const unreachable = "Can’t reach Carryall";

const driveFull = "The drive is almost full, so uploads are stopped";

export const failureText = (failure: Failure): string =>
  Match.value(failure).pipe(
    Match.tags({
      AliasTaken: ({ alias }) => `Another file already uses “${alias}”`,
      DriveFull: ({ freeBytes }) =>
        `${driveFull}. ${sizeLabel(freeBytes)} is free`,
      HashMismatch: () => "The file changed on the way. Try again",
      NotFound: () => "That file is no longer in Carryall",
      Refused: ({ reason }) => reason,
      SchemaError: () => "Carryall sent something this page can’t read. Reload",
      TransferFailed: ({ status }) =>
        status === 507 ? driveFull : "The connection dropped",
      UploadIncomplete: () => "The upload stopped early. Try again",
    }),
    Match.orElse(() => unreachable)
  );
