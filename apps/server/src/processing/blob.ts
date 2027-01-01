import { Effect, FileSystem } from "effect";

import { runTool } from "./tool.ts";

export interface Blob {
  readonly sha256: string;
  readonly path: string;
  readonly folder: string;
  readonly temporary: string;
}

export type Kind = "audio" | "image" | "other" | "pdf" | "video";

const signatures: readonly (readonly [Kind, RegExp])[] = [
  ["pdf", /^%PDF-/u],
  ["image", /^(?:\u00FF\u00D8\u00FF|\u0089PNG|GIF8[79]a|RIFF.{4}WEBP)/su],
  ["image", /^(?:II\*|MM.\*)/su],
  ["image", /^.{4}ftyp(?:avi[fs]|he[iv][cfmsx]|mif1|msf1)/su],
  ["audio", /^(?:ID3\p{Cc}|fLaC|OggS|RIFF.{4}WAVE|.{4}ftypM4[AB])/su],
  ["audio", /^\u00FF[\u00E2-\u00E7\u00F0-\u00FD]/u],
  ["video", /^(?:.{4}ftyp|.E\u00DF\u00A3|RIFF.{4}AVI )/su],
];

const mostPixels = 60_000_000;

export const kindOf = ({ path }: Blob): Effect.Effect<Kind> =>
  Effect.promise(() => Bun.file(path).slice(0, 16).bytes()).pipe(
    Effect.map((head) => {
      const start = Buffer.from(head).toString("latin1");

      return (
        signatures.find(([, signature]) => signature.test(start))?.[0] ??
        "other"
      );
    })
  );

export const isTooLarge = Effect.fnUntraced(function* isTooLarge({
  path,
}: Blob) {
  const [header = ""] = yield* runTool("vipsheader", [path]);

  const { height, width } =
    /: (?<width>\d+)x(?<height>\d+) /u.exec(header)?.groups ?? {};

  return !(Number(width) * Number(height) <= mostPixels);
});

export const temporaryFolder = Effect.fnUntraced(function* temporaryFolder({
  temporary,
}: Blob) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(temporary, { recursive: true });

  return yield* fs.makeTempDirectoryScoped({ directory: temporary });
});
