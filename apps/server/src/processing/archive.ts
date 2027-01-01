import type { ArchiveEntry } from "@carryall/contracts/domain";
import { ArchiveContents } from "@carryall/contracts/domain";
import { Effect, FileSystem, Schema, Stream } from "effect";

import type { Blob } from "./blob.ts";
import { store } from "./pictures.ts";
import { toolLines, ToolFailed } from "./tool.ts";

const mostEntries = 5000;

const listingSeconds = 180;

export const contentsFile = "tree.json";

const names = new Intl.Collator("en", { numeric: true });

interface Node {
  children: Map<string, Node> | null;
  folder: boolean;
  size: number;
}

const newNode = (): Node => ({ children: null, folder: false, size: 0 });

const childOf = (parent: Node, name: string): Node => {
  parent.children ??= new Map();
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

  const parts = plain.split("/").filter((part) => part !== "" && part !== ".");

  if (parts.length === 0 || parts[0] === "__MACOSX") {
    return;
  }

  const bytes = Number(size);
  let node = root;

  for (const part of parts) {
    node.folder = true;
    node = childOf(node, part);
    node.size += bytes;
  }

  node.folder ||= kind === "d";
};

const inOrder = ({ children }: Node): readonly (readonly [string, Node])[] =>
  [...(children ?? [])].toSorted(
    ([leftName, left], [rightName, right]) =>
      Number(right.folder) - Number(left.folder) ||
      names.compare(leftName, rightName)
  );

const shownRoot = (root: Node): Node => {
  const [only, ...others] = root.children?.values() ?? [];

  return only?.folder === true && others.length === 0 ? only : root;
};

const entriesOf = (root: Node): readonly ArchiveEntry[] => {
  const entries: ArchiveEntry[] = [];
  const folders: (readonly [string, Node])[] = [["", root]];

  for (const [parent, folder] of folders) {
    for (const [name, node] of inOrder(folder)) {
      if (entries.length === mostEntries) {
        return entries;
      }

      const path = `${parent}${name}`;

      entries.push({
        folder: node.folder,
        items: node.children?.size ?? 0,
        path,
        size: node.size,
      });

      if (node.children !== null) {
        folders.push([`${path}/`, node]);
      }
    }
  }

  return entries;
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

      if (root.children === null) {
        return yield* new ToolFailed({
          reason: "nothing in it",
          tool: "bsdtar",
        });
      }

      const shown = shownRoot(root);

      return yield* encode(
        new ArchiveContents({
          entries: entriesOf(shown),
          total: shown.children?.size ?? 0,
        })
      ).pipe(Effect.flatMap((json) => fs.writeFileString(to, json)));
    })
  );
