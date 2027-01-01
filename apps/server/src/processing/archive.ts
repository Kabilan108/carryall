import type { ArchiveEntry } from "@carryall/contracts/domain";
import { ArchiveContents } from "@carryall/contracts/domain";
import { Effect, FileSystem, Schema, Stream } from "effect";

import type { Blob } from "./blob.ts";
import { store } from "./pictures.ts";
import { toolLines, ToolFailed } from "./tool.ts";

const mostEntries = 200;

const listingSeconds = 180;

export const contentsFile = "contents.json";

const names = new Intl.Collator("en", { numeric: true });

interface Node {
  readonly children: Map<string, Node>;
  folder: boolean;
  size: number;
}

const newNode = (): Node => ({ children: new Map(), folder: false, size: 0 });

const childOf = (parent: Node, name: string): Node => {
  const child = parent.children.get(name) ?? newNode();
  parent.children.set(name, child);

  return child;
};

const listed =
  /^(?<kind>\S)\S*\s+\d+\s+\S+\s+\S+\s+(?<size>\d+)\s+\S+\s+\S+\s+\S+\s(?<path>.*)$/u;

const addLine = (root: Node, line: string): void => {
  const { kind, path = "", size } = listed.exec(line)?.groups ?? {};

  const plain =
    kind === "l" || kind === "h"
      ? path.replace(/ (?:->|link to) .*$/u, "")
      : path;

  const [top, inside, ...deeper] = plain
    .split("/")
    .filter((part) => part !== "" && part !== ".");

  if (top === undefined || top === "__MACOSX") {
    return;
  }

  const bytes = Number(size);
  const first = childOf(root, top);
  first.size += bytes;
  first.folder ||= kind === "d" || inside !== undefined;

  if (inside !== undefined) {
    const second = childOf(first, inside);
    second.size += bytes;
    second.folder ||= kind === "d" || deeper.length > 0;
  }
};

const entriesOf = ({ children }: Node): readonly ArchiveEntry[] =>
  [...children]
    .map(([name, { folder, size }]) => ({ folder, name, size }))
    .toSorted(
      (left, right) =>
        Number(right.folder) - Number(left.folder) ||
        names.compare(left.name, right.name)
    );

const topLevel = (root: Node): readonly ArchiveEntry[] => {
  const [only, ...others] = root.children.values();

  return entriesOf(only?.folder === true && others.length === 0 ? only : root);
};

const encode = Schema.encodeEffect(Schema.fromJsonString(ArchiveContents));

export const readContents = Schema.decodeEffect(
  Schema.fromJsonString(ArchiveContents)
);

export const listContents = (blob: Blob) =>
  store(blob, contentsFile, (to) =>
    Effect.gen(function* list() {
      const fs = yield* FileSystem.FileSystem;
      const root = newNode();

      yield* toolLines(
        "env",
        ["LC_ALL=C.UTF-8", "bsdtar", "--numeric-owner", "-tvf", blob.path],
        listingSeconds
      ).pipe(
        Stream.runForEach((line) =>
          Effect.sync(() => {
            addLine(root, line);
          })
        )
      );

      const entries = topLevel(root);

      if (root.children.size === 0) {
        return yield* new ToolFailed({
          reason: "nothing in it",
          tool: "bsdtar",
        });
      }

      return yield* encode(
        new ArchiveContents({
          entries: entries.slice(0, mostEntries),
          total: entries.length,
        })
      ).pipe(Effect.flatMap((json) => fs.writeFileString(to, json)));
    })
  );
