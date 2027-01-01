import type { Release } from "@carryall/client/state/updates";
import type { Entry } from "@carryall/client/view/listing";
import { filePath } from "@carryall/contracts/routes";
import { Schema } from "effect";

export type DownloadMode = "save" | "open" | "share";

export const downloadRequest = <Mode extends DownloadMode | "update">(
  origin: string,
  id: number,
  mode: Mode,
  { version }: Pick<Entry, "version">
) => {
  const { fileName, mediaType, sha256, size } = version;

  return {
    id,
    mode,
    origin,
    path: filePath(sha256, fileName),
    fileName,
    mediaType,
    sha256,
    size,
  };
};

export const updateRequest = (
  origin: string,
  id: number,
  release: Release
) => ({
  ...downloadRequest(origin, id, "update", release),
  versionCode: release.versionCode,
});

export type DownloadRequest =
  | ReturnType<typeof downloadRequest<DownloadMode>>
  | ReturnType<typeof updateRequest>;

export const Progress = Schema.Struct({
  id: Schema.Int,
  stage: Schema.Literals(["download", "save"]),
  bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const Result = Schema.Literals([
  "done",
  "cancelled",
  "invalid",
  "busy",
  "package",
  "permission",
  "noApp",
  "mismatch",
  "missing",
  "full",
  "saveFailed",
  "failed",
]);

export const canRetry = (result: typeof Result.Type) =>
  result === "failed" ||
  result === "permission" ||
  result === "mismatch" ||
  result === "full" ||
  result === "saveFailed";
