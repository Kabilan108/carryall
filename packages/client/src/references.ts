import type { Item, Version } from "@carryall/contracts/domain";

import { newestVersion } from "./view/files.ts";

export interface Referenced {
  readonly item: Item;
  readonly version: Version;
  readonly exact: boolean;
}

const linkPattern =
  /^(?:https?:\/\/[^/]+)?\/(?:f\/(?<hash>[0-9a-f]{16,64})(?:\/(?<name>[^/?#]*))?|i\/(?<id>[^/?#]+)(?:\/latest)?|(?<alias>[^/?#]+)\/latest)\/?(?:[?#]|$)/u;

const decodeName = (name: string): string => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

const withContents = (
  items: readonly Item[],
  hash: string,
  name: string
): readonly Referenced[] => {
  const matching = items.flatMap((item) =>
    item.versions
      .filter(({ sha256 }) => sha256.startsWith(hash))
      .map((version) => ({ exact: true, item, version }))
  );

  const named = matching.filter(({ version }) => version.fileName === name);

  return named.length === 0 ? matching : named;
};

export const findReferenced = (
  items: readonly Item[],
  reference: string
): readonly Referenced[] => {
  const link = linkPattern.exec(reference)?.groups;

  const {
    alias,
    hash,
    id,
    name = "",
  } = link ?? {
    alias: reference,
    id: reference,
  };

  return hash === undefined
    ? items.flatMap((item) =>
        item.id === id || (item.alias !== null && item.alias === alias)
          ? [{ exact: false, item, version: newestVersion(item) }]
          : []
      )
    : withContents(items, hash, decodeName(name));
};
