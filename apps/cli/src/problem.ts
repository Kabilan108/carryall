import type { TransferFailed } from "@carryall/client/uploader";
import { sizeLabel } from "@carryall/client/view/sizes";
import type {
  AliasTaken,
  DriveFull,
  HashMismatch,
  NotFound,
  Refused,
  UploadIncomplete,
} from "@carryall/contracts/errors";
import type { Config, PlatformError } from "effect";
import { Match, Schema } from "effect";
import type { CliError } from "effect/cli";
import type { HttpClientError } from "effect/http";

export class Problem extends Schema.TaggedError<Problem>()("Problem", {
  code: Schema.String,
  message: Schema.String,
}) {}

export type Failure =
  | AliasTaken
  | CliError.CliError
  | Config.ConfigError
  | DriveFull
  | HashMismatch
  | HttpClientError.HttpClientError
  | NotFound
  | PlatformError.PlatformError
  | Problem
  | Refused
  | Schema.SchemaError
  | TransferFailed
  | UploadIncomplete;

const answered = (status: number) => ({
  code: "ServerError",
  message: `The server answered with status ${status}.`,
});

const fileProblem = ({ message, reason }: PlatformError.PlatformError) => {
  const path = "pathOrDescriptor" in reason ? reason.pathOrDescriptor : "";

  return Match.value(reason).pipe(
    Match.tag("NotFound", () => ({
      code: "FileNotFound",
      message: `There is no file or folder at ${path}.`,
    })),
    Match.tag("PermissionDenied", () => ({
      code: "PermissionDenied",
      message: `You don't have permission for ${path}.`,
    })),
    Match.orElse(() => ({ code: "FileError", message }))
  );
};

export const explain = Match.type<Failure>().pipe(
  Match.tags({
    ConfigError: () => ({
      code: "NotConfigured",
      message: "Set CARRYALL_URL to the address of your Carryall server.",
    }),
    DriveFull: ({ _tag, freeBytes }) => ({
      code: _tag,
      message: `The server doesn't have room for this file. It has ${sizeLabel(freeBytes)} free, but holds some back. Try a smaller file or retry later.`,
    }),
    HashMismatch: ({ _tag }) => ({
      code: _tag,
      message:
        "The contents changed while sending, so nothing was saved. Try again.",
    }),
    HttpClientError: ({ response }) =>
      response === undefined
        ? {
            code: "Unreachable",
            message:
              "Can't reach Carryall. Check CARRYALL_URL and that Tailscale is connected.",
          }
        : answered(response.status),
    NotFound: ({ _tag, what }) => ({
      code: _tag,
      message: `Couldn't find ${what}.`,
    }),
    PlatformError: fileProblem,
    Problem: ({ code, message }) => ({ code, message }),
    Refused: ({ _tag, reason }) => ({ code: _tag, message: reason }),
    ShowHelp: ({ errors }) => ({
      code: "InvalidArguments",
      message: errors.map(({ message }) => message).join("\n"),
    }),
    TransferFailed: ({ status }) =>
      status === undefined
        ? {
            code: "Disconnected",
            message:
              "The connection kept dropping. Run the same command again.",
          }
        : answered(status),
  }),
  Match.orElse(({ _tag, message }) => ({ code: _tag, message }))
);
