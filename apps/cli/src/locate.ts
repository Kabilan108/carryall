import { Carryall } from "@carryall/client/api";
import type { Referenced } from "@carryall/client/references";
import { findReferenced } from "@carryall/client/references";
import { NotFound } from "@carryall/contracts/errors";
import { itemPath } from "@carryall/contracts/routes";
import { Effect, Option } from "effect";

import { Problem } from "./problem.ts";

export const allItems = Effect.gen(function* allItems() {
  const { items } = yield* Carryall;

  return (yield* items.list({ query: {} })).items ?? [];
});

const locateAll = Effect.fnUntraced(function* locateAll(reference: string) {
  const [first, ...others] = findReferenced(yield* allItems, reference);

  return first === undefined
    ? yield* new NotFound({ what: reference })
    : ([first, ...others] as const);
});

const severalItems = (matches: readonly Referenced[]) =>
  new Problem({
    code: "Ambiguous",
    message: `Several items match. Use one of these: ${[...new Set(matches.map(({ item }) => itemPath(item.id)))].join(", ")}`,
  });

const inOneItem = Effect.fnUntraced(function* inOneItem(reference: string) {
  const matches = yield* locateAll(reference);
  const [{ item }] = matches;

  return matches.every((match) => match.item.id === item.id)
    ? matches
    : yield* severalItems(matches);
});

export const locateItem = Effect.fn("locateItem")(function* locateItem(
  reference: string
) {
  const [{ item }] = yield* inOneItem(reference);

  return item;
});

const numbered = Effect.fnUntraced(function* numbered(
  reference: string,
  number: number
) {
  const item = yield* locateItem(reference);
  const version = item.versions.find((one) => one.number === number);

  return version === undefined
    ? yield* new NotFound({ what: `version ${number} of ${reference}` })
    : { exact: true, item, version };
});

export const locateVersion = Effect.fn("locateVersion")(function* locateVersion(
  reference: string,
  number: Option.Option<number>
) {
  if (Option.isSome(number)) {
    return yield* numbered(reference, number.value);
  }

  const matches = yield* inOneItem(reference);

  return matches.length === 1
    ? matches[0]
    : yield* new Problem({
        code: "Ambiguous",
        message: `This link fits versions ${matches.map(({ version }) => version.number).join(", ")}. Choose one with --version.`,
      });
});

export const locateFile = Effect.fn("locateFile")(function* locateFile(
  reference: string,
  number: Option.Option<number>
) {
  if (Option.isSome(number)) {
    return yield* numbered(reference, number.value);
  }

  const matches = yield* locateAll(reference);
  const [first] = matches;

  return matches.every(
    ({ version }) =>
      version.sha256 === first.version.sha256 &&
      version.fileName === first.version.fileName
  )
    ? first
    : yield* severalItems(matches);
});
