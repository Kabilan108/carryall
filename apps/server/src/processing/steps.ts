import { Effect, Stream } from "effect";
import type { FileSystem, PlatformError } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";
import type { SqlError, Statement } from "effect/sql";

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
    blob: Blob,
    claim: string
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

const measureLength = Effect.fn("Steps.measureLength")(function* measureLength(
  blob: Blob
) {
  const kind = yield* kindOf(blob);

  if (kind !== "audio" && kind !== "video") {
    return "none";
  }

  const sql = yield* SqlClient.SqlClient;

  const [length] = yield* runTool("ffprobe", [
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,matroska,avi,mp3,aac,flac,ogg,wav",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    `file:${blob.path}`,
  ]);

  const seconds = Math.round(Number(length));

  if (!Number.isSafeInteger(seconds)) {
    return "none";
  }

  yield* sql`UPDATE blobs SET seconds = ${seconds} WHERE sha256 = ${blob.sha256}`;

  return "done";
});

const indexText = Effect.fn("Steps.indexText")(function* indexText(
  blob: Blob,
  claim: string
) {
  const sql = yield* SqlClient.SqlClient;
  const { sha256 } = blob;

  const isClaimed = sql`EXISTS (
    SELECT 1 FROM steps
    WHERE sha256 = ${sha256} AND name = 'text' AND claim = ${claim}
  )`;

  yield* sql`DELETE FROM passages WHERE sha256 = ${sha256} AND ${isClaimed}`;

  yield* Stream.runForEach(passagesIn(blob), ({ boxes, page, source, text }) =>
    Effect.gen(function* indexPassage() {
      const [row] = yield* sql<{
        readonly id: number;
      }>`INSERT INTO passages (sha256, source, page, text, boxes)
        SELECT ${sha256}, ${source}, ${page}, ${text}, ${boxes}
        WHERE ${isClaimed} RETURNING id`;

      if (row !== undefined) {
        yield* sql`INSERT INTO passageWords ${sql.insert({
          rowid: row.id,
          text: withoutMarks(text),
        })}`;
      }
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
  { name: "length", run: measureLength, visibleOutcomes: ["done"] },
  { name: "text", run: indexText, visibleOutcomes: [] },
];

export const queueSteps = (
  sql: SqlClient.SqlClient,
  condition: Statement.Fragment
) =>
  Effect.forEach(
    steps,
    ({ name }) => sql`INSERT OR IGNORE INTO steps
      (sha256, name, state, attempts)
      SELECT sha256, ${name}, 'waiting', 0 FROM blobs
      WHERE ${condition} ORDER BY rowid`,
    { discard: true }
  );
