import type { SearchHit } from "@carryall/contracts/domain";
import { Effect } from "effect";
import type { HttpClient } from "effect/http";
import { Atom } from "effect/reactivity";

import { Carryall } from "../api.ts";
import type { Items } from "./items.ts";

export interface Answer {
  readonly hits: readonly SearchHit[];
  readonly words: string;
}

const typingPause = "200 millis";

const nothing: Answer = { hits: [], words: "" };

export const createSearch = (
  runtime: Atom.AtomRuntime<Carryall | HttpClient.HttpClient>,
  items: Items
) => {
  const query = Atom.make("").pipe(Atom.keepAlive);
  const words = Atom.make((get) => get(query).trim());
  const revision = Atom.make((get) => get(items.listing).revision);

  const answer = runtime.atom(
    Effect.fnUntraced(function* answer(get) {
      const wanted = get(words);
      get(revision);

      if (wanted === "") {
        return nothing;
      }

      yield* Effect.sleep(typingPause);
      const { system } = yield* Carryall;
      const hits = yield* system.search({ query: { q: wanted } });

      return { hits, words: wanted };
    }),
    { initialValue: nothing }
  );

  return { answer, query, words };
};
