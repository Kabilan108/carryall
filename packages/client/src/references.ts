import type { Item, Version } from "@carryall/contracts/domain";

import { newestVersion } from "./view/files.ts";

export interface Referenced {
  readonly item: Item;
  readonly version: Version;
  readonly exact: boolean;
}

const linkPattern =
  /\/f\/(?<hash>[0-9a-f]{16,64})(?:\/|$)|\/i\/(?<id>[^/?#]+)|\/(?<alias>[^/?#]+)\/latest(?:[?#]|$)/u;

export const findReferenced = (
  items: readonly Item[],
  reference: string
): readonly Referenced[] => {
  const { alias, hash, id } = linkPattern.exec(reference)?.groups ?? {};

  if (hash !== undefined) {
    return items.flatMap((item) => {
      const version = item.versions
        .toSorted((left, right) => right.number - left.number)
        .find(({ sha256 }) => sha256.startsWith(hash));

      return version === undefined ? [] : [{ exact: true, item, version }];
    });
  }

  const key = id ?? alias ?? reference;

  const item =
    items.find((candidate) => candidate.id === key) ??
    items.find((candidate) => candidate.alias === key);

  return item === undefined
    ? []
    : [{ exact: false, item, version: newestVersion(item) }];
};
