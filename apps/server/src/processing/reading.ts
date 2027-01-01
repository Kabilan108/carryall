import { Effect, FileSystem, Option, Stream } from "effect";

import { isTooLarge, kindOf, temporaryFolder } from "./blob.ts";
import type { Blob } from "./blob.ts";
import { passageOf } from "./passage.ts";
import type { Word } from "./passage.ts";
import { runTool, toolLines } from "./tool.ts";

const longestText = 5_000_000;

const mostPages = 200;

const leastConfidence = 30;

const ocrSeconds = 180;

const pdfTag =
  /^\s*<(?<tag>\/?page|word)(?<attributes>[^>]*)>(?:(?<content>.*)<\/word>)?/u;

const entities: ReadonlyMap<string, string> = new Map([
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&apos;", "'"],
  ["&#39;", "'"],
  ["&amp;", "&"],
]);

const sidewaysPages = (information: readonly string[]) =>
  new Set(
    information.map((line) =>
      Number(/^Page +(?<page>\d+) rot: +(?:90|270)$/u.exec(line)?.groups?.page)
    )
  );

const readPdf = ({ path }: Blob) =>
  Stream.unwrap(
    Effect.gen(function* startReading() {
      const range = ["-f", "1", "-l", `${mostPages}`];

      const sideways = sidewaysPages(
        yield* runTool("pdfinfo", [...range, path])
      );

      return toolLines("pdftotext", [
        ...range,
        "-cropbox",
        "-bbox",
        path,
        "-",
      ]).pipe(
        Stream.mapAccum(
          () => ({ height: 1, page: 0, width: 1, words: new Array<Word>() }),
          (state, line) => {
            const {
              attributes = "",
              content = "",
              tag,
            } = pdfTag.exec(line)?.groups ?? {};

            const numbers = [...attributes.matchAll(/-?[\d.]+/gu)].map(Number);

            if (tag === "page") {
              const page = state.page + 1;
              const [across = 1, down = 1] = numbers;

              const [width, height] = sideways.has(page)
                ? [down, across]
                : [across, down];

              return [{ height, page, width, words: [] }, []];
            }

            if (tag === "word") {
              state.words.push({
                edges: numbers.map(
                  (value, index) =>
                    value / (index % 2 === 0 ? state.width : state.height)
                ),
                text: content.replaceAll(
                  /&[a-z#\d]+;/gu,
                  (entity) => entities.get(entity) ?? entity
                ),
              });
            }

            return [
              state,
              tag === "/page"
                ? [passageOf("pdf", state.page, state.words)]
                : [],
            ];
          }
        )
      );
    })
  );

const readImage = Effect.fnUntraced(function* readImage(blob: Blob) {
  const upright = `${yield* temporaryFolder(blob)}/upright.png`;
  yield* runTool("vips", ["autorot", blob.path, `${upright}[compression=1]`]);

  const rows = yield* runTool(
    "tesseract",
    [upright, "stdout", "-l", "eng", "tsv"],
    ocrSeconds
  );

  const [, picture, ...boxes] = rows.map((row) => {
    const columns = row.split("\t");

    const [left = 0, top = 0, width = 0, height = 0] = columns
      .slice(6, 10)
      .map(Number);

    const [level, confidence, text = ""] = [
      columns[0],
      Number(columns[10]),
      columns[11],
    ];

    return { confidence, height, left, level, text, top, width };
  });

  if (picture === undefined) {
    return [];
  }

  const words = boxes
    .filter(
      ({ confidence, level }) => level === "5" && confidence >= leastConfidence
    )
    .map(({ height, left, text, top, width }) => ({
      edges: [
        left / picture.width,
        top / picture.height,
        (left + width) / picture.width,
        (top + height) / picture.height,
      ],
      text,
    }));

  return [passageOf("image", null, words)];
}, Effect.scoped);

const encodingOf = ([first, second]: Uint8Array) => {
  if (first === 0xff && second === 0xfe) {
    return "utf-16le";
  }

  return first === 0xfe && second === 0xff ? "utf-16be" : "utf-8";
};

const decode = Option.liftThrowable((bytes: Uint8Array) =>
  new TextDecoder(encodingOf(bytes), { fatal: true }).decode(bytes)
);

const escape = "\u001B";

const bell = "\u0007";

const terminalControls = new RegExp(
  [
    `${escape}(?:${[
      String.raw`\[[0-?]*[ -/]*[@-~]`,
      String.raw`[\]PX^_][^${bell}${escape}]*(?:${bell}|${escape}\\)`,
      "[ -/]*[0-~]",
    ].join("|")})?`,
    String.raw`[^\n\b]?[\b]`,
  ].join("|"),
  "gu"
);

const isBinary = (text: string): boolean =>
  /(?![\t\n\v\f\r])\p{Cc}/u.test(text);

export const readableText = (path: string): Effect.Effect<string> =>
  Effect.promise(() => Bun.file(path).bytes()).pipe(
    Effect.map((bytes) =>
      Option.getOrElse(decode(bytes), () =>
        new TextDecoder("windows-1252").decode(bytes)
      ).replaceAll(terminalControls, "")
    )
  );

const readText = ({ path }: Blob) =>
  readableText(path).pipe(
    Effect.map((text) =>
      isBinary(text)
        ? []
        : [
            {
              boxes: null,
              page: null,
              source: "text" as const,
              text: text.normalize("NFKD"),
            },
          ]
    )
  );

export const passagesIn = (blob: Blob) =>
  Stream.unwrap(
    Effect.gen(function* choosePassages() {
      const fs = yield* FileSystem.FileSystem;
      const kind = yield* kindOf(blob);

      if (kind === "pdf") {
        return readPdf(blob);
      }

      if (kind === "image") {
        return (yield* isTooLarge(blob))
          ? Stream.empty
          : Stream.fromIterableEffect(readImage(blob));
      }

      const { size } = yield* fs.stat(blob.path);

      return kind === "other" && size <= longestText
        ? Stream.fromIterableEffect(readText(blob))
        : Stream.empty;
    })
  );
