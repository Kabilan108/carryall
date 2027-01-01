import type { Match } from "@carryall/contracts/domain";

export interface Shown {
  readonly after: string;
  readonly before: string;
  readonly hit: string;
  readonly partial: boolean;
}

interface Range {
  readonly end: number;
  readonly start: number;
}

const compose = (text: string): string => text.normalize("NFKC");

const originalOffset = (word: string, offset: number): number => {
  if (compose(word) === word) {
    return offset;
  }

  let composed = 0;
  let original = 0;

  for (const [letter] of word.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    composed += compose(letter).length;

    if (composed > offset) {
      break;
    }

    original += letter.length;
  }

  return original;
};

export const findMatch = (
  text: string,
  { after, before, hit }: Match
): Range | null => {
  const lead = /^\s/u.test(text) ? " " : "";
  const words: string[] = [];
  const places: { readonly at: number; readonly start: number }[] = [];
  let at = lead.length;

  for (const { 0: word, index } of text.matchAll(/\S+/gu)) {
    const composed = compose(word);
    words.push(composed);
    places.push({ at, start: index });
    at += composed.length + 1;
  }

  const tidied = `${lead}${words.join(" ")}${/\s$/u.test(text) ? " " : ""}`;
  const found = tidied.indexOf(`${before}${hit}${after}`);

  if (found === -1) {
    return null;
  }

  const offsetOf = (position: number): number => {
    const place = places.findLast((each) => each.at <= position);
    const start = place?.start ?? 0;
    const [word = ""] = /\S+/u.exec(text.slice(start)) ?? [];

    return start + originalOffset(word, position - (place?.at ?? 0));
  };

  const start = offsetOf(found + before.length);
  const end = offsetOf(found + before.length + hit.length);

  return { end, start };
};

export const textAround = (
  text: string,
  match: Match | null,
  longest: number
): Shown => {
  const found = match === null ? null : findMatch(text, match);

  if (found === null) {
    return {
      after: text.slice(0, longest),
      before: "",
      hit: "",
      partial: text.length > longest,
    };
  }

  const from = Math.max(
    0,
    Math.min(found.start - longest / 2, text.length - longest)
  );

  const to = from + longest;

  return {
    after: text.slice(found.end, to),
    before: text.slice(from, found.start),
    hit: text.slice(found.start, found.end),
    partial: text.length > longest,
  };
};
