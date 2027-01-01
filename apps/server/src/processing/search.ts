import { FoundText, Match, SearchHit } from "@carryall/contracts/domain";
import type { ItemId, Sha256 } from "@carryall/contracts/domain";
import { NotFound } from "@carryall/contracts/errors";
import { Array, Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Blobs } from "../blobs.ts";
import { boxAround, originalRange, withoutMarks } from "./passage.ts";
import type { Passage } from "./passage.ts";
import { readableText } from "./reading.ts";

interface VersionName {
  readonly itemId: ItemId;
  readonly number: number;
  readonly fileName: string;
  readonly sha256: string;
}

const mostWords = 32;

const excerptLength = 80;

const longestHit = 1000;

const shownAround = 100_000;

const letter = String.raw`[\p{L}\p{M}\p{N}]`;

const gap = String.raw`${letter}*[^\p{L}\p{M}\p{N}]+`;

const wordStart = `(?<!${letter})`;

const partStart = String.raw`(?:${wordStart}|(?<=\p{N})(?=\p{L})|(?<=\p{L}\p{M}*)(?=\p{N}))`;

const wordsOf = (query: string): readonly string[] =>
  (
    withoutMarks(query)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).slice(0, mostWords);

const patternOf = (word: string) =>
  Array.fromIterable(word)
    .map((character) => String.raw`${character}\p{M}*`)
    .join("");

const passagePatterns = (words: readonly string[]): readonly RegExp[] => {
  const patterns = words.map(patternOf);

  return [patterns.join(gap), ...patterns].map(
    (pattern) => new RegExp(`${wordStart}${pattern}`, "iu")
  );
};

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
  const blobs = yield* Blobs;
  const sql = yield* SqlClient.SqlClient;

  const findPassages = Effect.fnUntraced(function* findPassages(
    words: ReadonlySet<string>
  ) {
    let found: ReadonlyMap<string, Map<number, number>> | null = null;

    for (const word of words) {
      const rows = yield* sql<{
        readonly id: number;
        readonly sha256: string;
      }>`SELECT id, sha256 FROM passageWords
        JOIN passages ON passages.id = passageWords.rowid
        WHERE passageWords MATCH ${`"${word}"*`}`;

      const holding = new Map<string, Map<number, number>>();

      for (const { id, sha256 } of rows) {
        const wordsHeld =
          holding.get(sha256) ??
          (found === null ? new Map<number, number>() : found.get(sha256));

        if (wordsHeld !== undefined) {
          wordsHeld.set(id, (wordsHeld.get(id) ?? 0) + 1);
          holding.set(sha256, wordsHeld);
        }
      }

      found = holding;
    }

    return found ?? new Map<string, Map<number, number>>();
  });

  const find = Effect.fn("Search.find")(function* find(query: string) {
    const words = wordsOf(query);

    if (words.length === 0) {
      return [];
    }

    const patterns = words.map(patternOf);

    const inNames = patterns.map(
      (pattern) => new RegExp(`${partStart}${pattern}`, "iu")
    );

    const inPassages = passagePatterns(words);

    const passages = yield* findPassages(new Set(words));

    const versions = yield* sql<VersionName>`SELECT
      itemId, number, fileName, sha256 FROM versions
      JOIN items ON items.id = itemId
      ORDER BY items.updatedAt DESC, items.rowid DESC, number DESC`;

    const hits = new Map<ItemId, SearchHit>();

    for (const { fileName, itemId, number, sha256 } of versions) {
      if (!hits.has(itemId)) {
        const matches = [...matchName(fileName, inNames)];
        const wordsHeld = passages.get(sha256);

        if (wordsHeld !== undefined) {
          const contents = yield* sql<
            Passage & { readonly id: number }
          >`SELECT id, source, page, text, boxes FROM passages
            WHERE sha256 = ${sha256} AND ${sql.in("id", [...wordsHeld.keys()])}
            ORDER BY id`;

          matches.push(
            ...contents
              .toSorted(
                (one, other) =>
                  (wordsHeld.get(other.id) ?? 0) - (wordsHeld.get(one.id) ?? 0)
              )
              .flatMap((passage) => matchPassage(passage, inPassages))
          );
        }

        if (Array.isArrayNonEmpty(matches)) {
          hits.set(itemId, new SearchHit({ itemId, matches, version: number }));
        }
      }
    }

    return [...hits.values()];
  }, Effect.orDie);

  const foundText = Effect.fn("Search.foundText")(function* foundText(
    id: ItemId,
    number: number,
    query: string
  ) {
    const words = wordsOf(query);

    const [passage] = yield* sql<
      Pick<Passage, "text"> & { readonly sha256: Sha256 }
    >`SELECT text, versions.sha256
      FROM passages JOIN versions ON versions.sha256 = passages.sha256
      WHERE itemId = ${id} AND number = ${number} AND source = 'text'
      LIMIT 1`.pipe(Effect.orDie);

    if (passage !== undefined && words.length > 0) {
      const { text } = passage;

      for (const pattern of passagePatterns(words)) {
        const found = pattern.exec(text);

        if (found !== null) {
          const original = yield* readableText(blobs.blobPath(passage.sha256));

          const { end, start } = originalRange(original, {
            end: found.index + Math.min(found[0].length, longestHit),
            start: found.index,
          });

          const from = Math.max(0, start - shownAround);
          const to = end + shownAround;

          return new FoundText({
            after: original.slice(end, to),
            before: original.slice(from, start),
            hit: original.slice(start, end),
            partial: from > 0 || to < original.length,
          });
        }
      }
    }

    return yield* new NotFound({ what: "version" });
  });

  return { find, foundText };
});

export class Search extends Context.Service<
  Search,
  Effect.Success<typeof make>
>()("@carryall/server/processing/search") {
  static readonly layer = Layer.effect(Search, make);
}
