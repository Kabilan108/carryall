import { sentLabel, sizeLabel } from "@carryall/client/view/sizes";
import type { Item, Version } from "@carryall/contracts/domain";
import { filePath, itemPath, newestPath } from "@carryall/contracts/routes";
import type { Schema } from "effect";
import { Console, Effect, Stdio } from "effect";
import { Flag, GlobalFlag } from "effect/cli";

import { serverUrl } from "./server.ts";

export const Json = GlobalFlag.Setting("json")({
  flag: Flag.Boolean("json").pipe(
    Flag.withDescription(
      "Write JSON results to stdout and JSON errors to stderr"
    ),
    Flag.withDefault(false)
  ),
});

export const print = Effect.fnUntraced(function* print(
  json: Schema.Json,
  text: string
) {
  yield* Console.log((yield* Json) ? JSON.stringify(json) : text);
});

export const printable = (text: string): string =>
  text
    .replaceAll(/[\t\n\r]+/gu, " ")
    .replaceAll(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, "�");

export const describe = Effect.fnUntraced(function* describe(
  item: Item,
  version: Version
) {
  const base = yield* serverUrl;

  const link =
    item.kind === "link"
      ? itemPath(item.id)
      : filePath(version.sha256, version.fileName);

  return {
    addedBy: version.addedBy,
    alias: item.alias,
    createdAt: version.createdAt,
    expiresAt: version.expiresAt,
    from: version.from,
    id: item.id,
    kept: item.kept,
    kind: version.folder ? ("folder" as const) : item.kind,
    latest: `${base}${newestPath(item)}`,
    link: `${base}${link}`,
    name: version.fileName,
    sha256: version.sha256,
    size: version.size,
    url: item.url,
    version: version.number,
  };
});

export type Description = Effect.Success<ReturnType<typeof describe>>;

export const nameAndSize = ({ name, size }: Description): string =>
  `${printable(name)}  ${sizeLabel(size)}`;

export const progressLine = Effect.gen(function* progressLine() {
  const { stderrIsTerminal } = yield* Stdio.Stdio;
  const visible = (yield* stderrIsTerminal) && !(yield* Json);
  let shown = "";

  const show = (line: string) => {
    if (visible && line !== shown) {
      process.stderr.write(`\r\u001B[K${line}`);
      shown = line;
    }
  };

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      show("");
    })
  );

  return (done: number, size: number) => {
    show(`${Math.floor((done / size) * 100)}%  ${sentLabel(done, size)}`);
  };
});
