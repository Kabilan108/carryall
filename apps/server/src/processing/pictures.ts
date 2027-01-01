import { Effect, FileSystem } from "effect";

import { isTooLarge, kindOf, temporaryFolder } from "./blob.ts";
import type { Blob } from "./blob.ts";
import { runTool } from "./tool.ts";

const thumbnailWidth = 640;

const pageWidth = 1200;

const tallestWebp = 16_383;

export const thumbnailFile = "thumbnail.webp";

export const pageFile = (page: number): string => `page-${page}.webp`;

const shrink = (from: string, to: string, width: number) =>
  runTool("vips", [
    "thumbnail",
    from,
    `${to}[Q=80,keep=none]`,
    `${width}`,
    "--height",
    `${tallestWebp}`,
    "--size",
    "down",
    "--output-profile",
    "srgb",
  ]);

const drawPage = Effect.fnUntraced(function* drawPage(
  from: string,
  to: string,
  page: number,
  width: number
) {
  yield* runTool("pdftoppm", [
    "-f",
    `${page}`,
    "-singlefile",
    "-cropbox",
    "-scale-dimension-before-rotation",
    "-scale-to-x",
    `${width}`,
    "-scale-to-y",
    "-1",
    "-tiff",
    from,
    to,
  ]);

  yield* shrink(`${to}.tif`, to, width);
});

const drawFrame = (from: string, to: string) =>
  runTool("ffmpeg", [
    "-nostdin",
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,matroska,avi",
    "-threads",
    "2",
    "-i",
    `file:${from}`,
    "-frames:v",
    "1",
    "-vf",
    `thumbnail=50,scale='min(${thumbnailWidth},iw)':-2`,
    "-c:v",
    "libwebp",
    "-quality",
    "80",
    "-f",
    "webp",
    to,
  ]);

export const store = Effect.fnUntraced(function* store<E, R>(
  blob: Blob,
  name: string,
  draw: (to: string) => Effect.Effect<unknown, E, R>
) {
  const fs = yield* FileSystem.FileSystem;
  const drawn = `${yield* temporaryFolder(blob)}/${name}`;
  yield* draw(drawn);
  yield* fs.makeDirectory(blob.folder, { recursive: true });
  yield* fs.rename(drawn, `${blob.folder}/${name}`);
}, Effect.scoped);

export const renderPage = (blob: Blob, page: number) =>
  store(blob, pageFile(page), (to) => drawPage(blob.path, to, page, pageWidth));

export const drawThumbnail = Effect.fn("Pictures.drawThumbnail")(
  function* drawThumbnail(blob: Blob) {
    const kind = yield* kindOf(blob);

    if (
      kind === "audio" ||
      kind === "other" ||
      (kind === "image" && (yield* isTooLarge(blob)))
    ) {
      return "none" as const;
    }

    const draw = {
      image: (to: string) => shrink(blob.path, to, thumbnailWidth),
      pdf: (to: string) => drawPage(blob.path, to, 1, thumbnailWidth),
      video: (to: string) => drawFrame(blob.path, to),
    }[kind];

    yield* store(blob, thumbnailFile, draw);

    return "done" as const;
  }
);
