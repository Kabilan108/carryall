import { Effect, Stream } from "effect";
import type { FileSystem, PlatformError } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql";

import { kindOf } from "./blob.ts";
import type { Blob } from "./blob.ts";
import { withoutMarks } from "./passage.ts";
import { drawThumbnail } from "./pictures.ts";
import { passagesIn } from "./reading.ts";
import { runTool, ToolFailed } from "./tool.ts";

export type Outcome = "done" | "failed" | "none";

interface Step {
  readonly name: string;
  readonly visibleOutcomes: readonly Outcome[];
  readonly run: (
    blob: Blob
  ) => Effect.Effect<
    "done" | "none",
    PlatformError.PlatformError | SqlError.SqlError | ToolFailed,
    | ChildProcessSpawner.ChildProcessSpawner
    | FileSystem.FileSystem
    | SqlClient.SqlClient
  >;
}

const countPages = Effect.fn("Steps.countPages")(function* countPages(
  blob: Blob
) {
  if ((yield* kindOf(blob)) !== "pdf") {
    return "none";
  }

  const sql = yield* SqlClient.SqlClient;

  const [pageCount] = (yield* runTool("pdfinfo", [blob.path])).flatMap(
    (line) => /^Pages: +(?<count>\d+)$/u.exec(line)?.groups?.count ?? []
  );

  if (pageCount === undefined) {
    return yield* new ToolFailed({ reason: "no page count", tool: "pdfinfo" });
  }

  yield* sql`UPDATE blobs SET pageCount = ${Number(pageCount)} WHERE sha256 = ${blob.sha256}`;

  return "done";
});

const indexText = Effect.fn("Steps.indexText")(function* indexText(blob: Blob) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM passages WHERE sha256 = ${blob.sha256}`;

  yield* Stream.runForEach(passagesIn(blob), (passage) =>
    Effect.gen(function* indexPassage() {
      const [row] = yield* sql<{
        readonly id: number;
      }>`INSERT INTO passages ${sql.insert({ ...passage, sha256: blob.sha256 })} RETURNING id`;

      yield* sql`INSERT INTO passageWords ${sql.insert({
        rowid: row?.id,
        text: withoutMarks(passage.text),
      })}`;
    }).pipe(sql.withTransaction)
  );

  return "done" as const;
});

export const steps: readonly Step[] = [
  {
    name: "thumbnail",
    run: drawThumbnail,
    visibleOutcomes: ["done", "failed", "none"],
  },
  { name: "pages", run: countPages, visibleOutcomes: ["done"] },
  { name: "text", run: indexText, visibleOutcomes: [] },
];
