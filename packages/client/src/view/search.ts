import type { Item, Match, SearchHit } from "@carryall/contracts/domain";

import type { FileType } from "./files.ts";
import { newestFirst } from "./files.ts";

export interface Segment {
  readonly hit: boolean;
  readonly start: number;
  readonly text: string;
}

export interface Found {
  readonly item: Item;
  readonly match: Match | null;
  readonly version: Item["versions"][number];
}

const escapeForPattern = (word: string): string =>
  word.replaceAll(/[\\^$.*+?()[\]{}|/-]/gu, String.raw`\$&`);

export const markWords = (text: string, query: string): readonly Segment[] => {
  const words = query.split(/\s+/u).filter((word) => word !== "");

  if (words.length === 0) {
    return [{ hit: false, start: 0, text }];
  }

  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${words.map(escapeForPattern).join("|")})`,
    "giu"
  );

  const segments: Segment[] = [];
  let end = 0;

  for (const found of text.matchAll(pattern)) {
    if (found.index > end) {
      segments.push({
        hit: false,
        start: end,
        text: text.slice(end, found.index),
      });
    }

    end = found.index + found[0].length;
    segments.push({ hit: true, start: found.index, text: found[0] });
  }

  if (end < text.length) {
    segments.push({ hit: false, start: end, text: text.slice(end) });
  }

  return segments;
};

const inContents = (match: Match): boolean => match.source !== "name";

const locate = (
  items: ReadonlyMap<string, Item>,
  hit: SearchHit
): Omit<Found, "match"> | null => {
  const item = items.get(hit.itemId);

  const version =
    item &&
    (item.versions.find(({ number }) => number === hit.version) ??
      newestFirst(item)[0]);

  return item && version ? { item, version } : null;
};

export const foundFiles = (
  items: readonly Item[],
  hits: readonly SearchHit[]
): readonly Found[] => {
  const byId = new Map<string, Item>(items.map((item) => [item.id, item]));

  return hits.flatMap((hit) => {
    const file = locate(byId, hit);

    return file
      ? [{ ...file, match: hit.matches.find(inContents) ?? null }]
      : [];
  });
};

export const foundPlaces = (
  items: readonly Item[],
  hits: readonly SearchHit[]
): readonly Found[] => {
  const byId = new Map<string, Item>(items.map((item) => [item.id, item]));

  return hits.flatMap((hit) => {
    const file = locate(byId, hit);

    return file
      ? hit.matches.filter(inContents).map((match) => ({ ...file, match }))
      : [];
  });
};

export const whereLabel = (match: Match): string => {
  if (match.page !== null) {
    return `Page ${match.page}`;
  }

  return match.source === "image" ? "Text in image" : "Text in file";
};

export const openLabel = (type: FileType, match: Match | null): string => {
  if (match !== null && match.page !== null) {
    return `Open page ${match.page}`;
  }

  if (type === "image") {
    return "Open image";
  }

  return type === "link" ? "Open page" : "Open file";
};
