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

type Matches = readonly [Referenced, ...Referenced[]];

const orNotFound = (
  [first, ...others]: readonly Referenced[],
  what: string
): Effect.Effect<Matches, NotFound> =>
  first === undefined
    ? new NotFound({ what })
    : Effect.succeed([first, ...others]);

const contentsAt = Effect.fnUntraced(function* contentsAt(reference: string) {
  return yield* orNotFound(
    findReferenced(yield* allItems, reference),
    reference
  );
});

const severalItems = (matches: Matches) =>
  new Problem({
    code: "Ambiguous",
    message: `Several items match. Check 'carry ls --json' to choose among ${[...new Set(matches.map(({ item }) => itemPath(item.id)))].join(", ")}. With rm, add --version N to delete just one version.`,
  });

const severalVersions = (matches: Matches) =>
  new Problem({
    code: "Ambiguous",
    message: `This link fits versions ${matches.map(({ version }) => version.number).join(", ")}. Choose one with --version.`,
  });

const inOneItem = (matches: Matches): Effect.Effect<Matches, Problem> =>
  matches.every(({ item }) => item.id === matches[0].item.id)
    ? Effect.succeed(matches)
    : severalItems(matches);

const changeableAt = Effect.fnUntraced(function* changeableAt(
  reference: string
) {
  const matches = yield* contentsAt(reference);

  const named = matches.filter(
    ({ linkName, version }) =>
      linkName === null || linkName === version.fileName
  );

  return yield* inOneItem(yield* orNotFound(named, reference));
});

export const locateItem = Effect.fn("locateItem")(function* locateItem(
  reference: string
) {
  const [{ item }] = yield* changeableAt(reference);

  return item;
});

const numbered = Effect.fnUntraced(function* numbered(
  matches: Matches,
  number: number,
  reference: string
) {
  const [{ exact, item, linkName }] = matches;

  const versions = exact
    ? matches.map(({ version }) => version)
    : item.versions;

  const version = versions.find((one) => one.number === number);

  return version === undefined
    ? yield* new NotFound({ what: `version ${number} of ${reference}` })
    : { exact: true, item, linkName, version };
});

export const locateVersion = Effect.fn("locateVersion")(function* locateVersion(
  reference: string,
  number: Option.Option<number>
) {
  const matches = yield* changeableAt(reference);

  if (Option.isSome(number)) {
    return yield* numbered(matches, number.value, reference);
  }

  return matches.length === 1 ? matches[0] : yield* severalVersions(matches);
});

export const locateFile = Effect.fn("locateFile")(function* locateFile(
  reference: string,
  number: Option.Option<number>,
  extract: boolean
) {
  const matches = yield* contentsAt(reference);

  if (Option.isSome(number)) {
    return yield* numbered(yield* inOneItem(matches), number.value, reference);
  }

  const [first] = matches;

  const sameFile = matches.every(
    ({ exact, linkName, version }) =>
      exact &&
      version.sha256 === first.version.sha256 &&
      (!extract || version.folder === first.version.folder) &&
      (linkName !== null || version.fileName === first.version.fileName)
  );

  return matches.length === 1 || sameFile
    ? first
    : yield* severalVersions(yield* inOneItem(matches));
});
