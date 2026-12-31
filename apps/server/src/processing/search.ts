import { Match, SearchHit } from "@carryall/contracts/domain";
import type { ItemId } from "@carryall/contracts/domain";
import { Array, Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { boxAround, withoutMarks } from "./passage.ts";
import type { Passage } from "./passage.ts";

interface VersionName {
  readonly itemId: ItemId;
  readonly number: number;
  readonly fileName: string;
  readonly sha256: string;
}

const mostWords = 32;

const excerptLength = 80;

const letter = String.raw`[\p{L}\p{M}\p{N}]`;

const gap = String.raw`${letter}*[^\p{L}\p{M}\p{N}]+`;

const wordStart = `(?<!${letter})`;

const partStart = String.raw`(?:${wordStart}|(?<=\p{N})(?=\p{L})|(?<=\p{L}\p{M}*)(?=\p{N}))`;

const wordsOf = (query: string): readonly string[] =>
  (withoutMarks(query).match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, mostWords);

const patternOf = (word: string) =>
  Array.fromIterable(word)
    .map((character) => String.raw`${character}\p{M}*`)
    .join("");

const tidy = (text: string) => text.replaceAll(/\s+/gu, " ").normalize("NFC");

const matchName = (
  fileName: string,
  patterns: readonly RegExp[]
): readonly Match[] => {
  const name = fileName.normalize("NFKD");

  const matches = patterns.flatMap((pattern) => {
    const found = pattern.exec(name);

    return found === null
      ? []
      : [
          new Match({
            after: name.slice(found.index + found[0].length).normalize("NFC"),
            before: name.slice(0, found.index).normalize("NFC"),
            box: null,
            hit: found[0].normalize("NFC"),
            page: null,
            source: "name",
          }),
        ];
  });

  return matches.length === patterns.length ? matches : [];
};

const matchPassage = (
  passage: Passage,
  patterns: readonly RegExp[]
): readonly Match[] => {
  const { page, source, text } = passage;

  for (const pattern of patterns) {
    const found = pattern.exec(text);

    if (found !== null) {
      const start = found.index;
      const end = start + found[0].length;
      const from = Math.max(0, start - excerptLength);
      const before = text.slice(from, start);
      const after = text.slice(end, end + excerptLength);

      return [
        new Match({
          after: tidy(
            end + excerptLength < text.length
              ? after.replace(/\s\S*$/u, "")
              : after
          ),
          before: tidy(from > 0 ? before.replace(/^\S*\s/u, "") : before),
          box: boxAround(passage, start, end),
          hit: tidy(found[0]),
          page,
          source,
        }),
      ];
    }
  }

  return [];
};

const make = Effect.gen(function* make() {
  const sql = yield* SqlClient.SqlClient;

  const find = Effect.fn("Search.find")(function* find(query: string) {
    const words = wordsOf(query);

    if (words.length === 0) {
      return [];
    }

    const patterns = words.map(patternOf);
    const [first = ""] = patterns;

    const inNames = patterns.map(
      (pattern) => new RegExp(`${partStart}${pattern}`, "iu")
    );

    const inPassages = [patterns.join(gap), first].map(
      (pattern) => new RegExp(`${wordStart}${pattern}`, "iu")
    );

    const rows = yield* sql<{
      readonly id: number;
      readonly sha256: string;
    }>`SELECT id, sha256 FROM passageWords
      JOIN passages ON passages.id = passageWords.rowid
      WHERE passageWords MATCH ${words.map((word) => `"${word}"*`).join(" ")}
      ORDER BY id`;

    const passages = Array.groupBy(rows, ({ sha256 }) => sha256);

    const versions = yield* sql<VersionName>`SELECT
      itemId, number, fileName, sha256 FROM versions
      JOIN items ON items.id = itemId
      ORDER BY items.updatedAt DESC, items.rowid DESC, number DESC`;

    const hits = new Map<ItemId, SearchHit>();

    for (const { fileName, itemId, number, sha256 } of versions) {
      const found = passages[sha256] ?? [];

      if (!hits.has(itemId)) {
        const matches = [...matchName(fileName, inNames)];

        if (found.length > 0) {
          const contents = yield* sql<Passage>`SELECT source, page, text, boxes
            FROM passages WHERE ${sql.in(
              "id",
              found.map(({ id }) => id)
            )}
            ORDER BY id`;

          matches.push(
            ...contents.flatMap((passage) => matchPassage(passage, inPassages))
          );
        }

        if (Array.isArrayNonEmpty(matches)) {
          hits.set(itemId, new SearchHit({ itemId, matches, version: number }));
        }
      }
    }

    return [...hits.values()];
  }, Effect.orDie);

  return { find };
});

export class Search extends Context.Service<
  Search,
  Effect.Success<typeof make>
>()("@carryall/server/processing/search") {
  static readonly layer = Layer.effect(Search, make);
}
