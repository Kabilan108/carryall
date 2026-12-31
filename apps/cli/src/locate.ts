import { Carryall } from "@carryall/client/api";
import { findReferenced } from "@carryall/client/references";
import { NotFound } from "@carryall/contracts/errors";
import { Effect, Option } from "effect";

import { Problem } from "./problem.ts";

export const allItems = Effect.gen(function* allItems() {
  const { items } = yield* Carryall;

  return (yield* items.list({ query: {} })).items ?? [];
});

export const locate = Effect.fn("locate")(function* locate(reference: string) {
  const [found, ...others] = findReferenced(yield* allItems, reference);

  if (found === undefined) {
    return yield* new NotFound({ what: reference });
  }

  return { found, others };
});

export const locateOne = Effect.fn("locateOne")(function* locateOne(
  reference: string,
  number: Option.Option<number>
) {
  const { found, others } = yield* locate(reference);

  if (others.length > 0) {
    return yield* new Problem({
      code: "Ambiguous",
      message: `Several items have these contents. Use an ID: ${[found, ...others].map(({ item }) => item.id).join(", ")}`,
    });
  }

  const version = Option.match(number, {
    onNone: () => found.version,
    onSome: (wanted) =>
      found.item.versions.find((candidate) => candidate.number === wanted),
  });

  if (version === undefined) {
    return yield* new NotFound({
      what: `version ${Option.getOrThrow(number)} of ${reference}`,
    });
  }

  return { ...found, version };
});
