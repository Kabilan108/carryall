import type { Item, Match, SearchHit } from "@carryall/contracts/domain";

import { previewOf, typeOf } from "./files.ts";
import type { Entry } from "./listing.ts";
import { entryOf } from "./listing.ts";

export interface Segment {
  readonly hit: boolean;
  readonly start: number;
  readonly text: string;
}

const separators = /[^\p{L}\p{M}\p{N}]+/u;

export const markWords = (text: string, query: string): readonly Segment[] => {
  const words = query.split(separators).filter((word) => word !== "");

  if (words.length === 0) {
    return [{ hit: false, start: 0, text }];
  }

  const pattern = new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])(?:${words.join("|")})`,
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

const spaced = (text: string): string =>
  text
    .split(/\s+/u)
    .map((part) => part.replaceAll(/[$()*+./?[\\\]^{|}]/gu, String.raw`\$&`))
    .join(String.raw`\s+`);

export const findMatch = (text: string, match: Match): Segment | null => {
  const { after, before, hit } = match;

  for (const [lead, trail] of [
    [before, after],
    [before, ""],
    ["", ""],
  ] as const) {
    const found = new RegExp(
      `(?<lead>${spaced(lead)})(?<hit>${spaced(hit)})${spaced(trail)}`,
      "u"
    ).exec(text);

    if (found?.groups) {
      const { hit: words = "", lead: skipped = "" } = found.groups;

      return { hit: true, start: found.index + skipped.length, text: words };
    }
  }

  return null;
};

const inContents = (match: Match): boolean => match.source !== "name";

const findEntry = (
  items: readonly Item[],
  { itemId, version }: SearchHit
): Entry | null => {
  const item = items.find(({ id }) => id === itemId);
  const matched = item?.versions.find(({ number }) => number === version);

  return item && matched ? entryOf(item, matched) : null;
};

export const foundPlaces = (
  items: readonly Item[],
  hits: readonly SearchHit[]
): readonly Entry[] =>
  hits.flatMap((hit) => {
    const entry = findEntry(items, hit);

    return hit.matches.flatMap((match, place) =>
      entry && inContents(match) ? [{ ...entry, match, place }] : []
    );
  });

export const foundFiles = (
  items: readonly Item[],
  hits: readonly SearchHit[]
): readonly Entry[] =>
  hits.flatMap((hit) => {
    const entry = findEntry(items, hit);
    const [place] = foundPlaces(items, [hit]);

    return entry ? [place ?? entry] : [];
  });

export const whereLabel = (match: Match): string => {
  if (match.page !== null) {
    return `Page ${match.page}`;
  }

  return match.source === "image" ? "Text in image" : "Text in file";
};

export const openLabel = ({ item, match, version }: Entry): string => {
  const type = typeOf(item, version);

  if (type === "link") {
    return "Open page";
  }

  if (previewOf(item, version) === "none") {
    return "Download";
  }

  if (match !== null && match.page !== null) {
    return `Open page ${match.page}`;
  }

  return type === "image" ? "Open image" : "Open file";
};
