import { Match, SearchHit } from "@carryall/contracts/domain";
import { Array, Context, Effect, Layer, RegExp } from "effect";

import { Items } from "./items.ts";

const separators = /[^\p{L}\p{M}\p{N}]+/u;

const patternsOf = (query: string) =>
  query
    .normalize("NFC")
    .split(separators)
    .filter((word) => word !== "")
    .map(
      (word) =>
        new RegExp.RegExp(
          String.raw`(?<![\p{L}\p{M}\p{N}])${RegExp.escape(word)}`,
          "iu"
        )
    );

const matchName = (
  fileName: string,
  patterns: ReturnType<typeof patternsOf>
): readonly Match[] => {
  const matches: Match[] = [];

  for (const pattern of patterns) {
    const found = pattern.exec(fileName);

    if (found === null) {
      return [];
    }

    const [hit] = found;

    matches.push(
      new Match({
        after: fileName.slice(found.index + hit.length),
        before: fileName.slice(0, found.index),
        box: null,
        hit,
        page: null,
        source: "name",
      })
    );
  }

  return matches;
};

const make = Effect.gen(function* make() {
  const items = yield* Items;

  const find = Effect.fn("Search.find")(function* find(query: string) {
    const patterns = patternsOf(query);

    return (yield* items.all).flatMap((item) => {
      for (const version of item.versions) {
        const matches = matchName(version.fileName, patterns);

        if (Array.isReadonlyArrayNonEmpty(matches)) {
          return [
            new SearchHit({
              itemId: item.id,
              matches,
              version: version.number,
            }),
          ];
        }
      }

      return [];
    });
  });

  return { find };
});

export class Search extends Context.Service<
  Search,
  Effect.Success<typeof make>
>()("@carryall/server/search") {
  static readonly layer = Layer.effect(Search, make);
}
