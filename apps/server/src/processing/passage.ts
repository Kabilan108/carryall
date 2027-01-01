import { Box } from "@carryall/contracts/domain";
import type { Match } from "@carryall/contracts/domain";

export interface Passage {
  readonly source: Match["source"];
  readonly page: number | null;
  readonly text: string;
  readonly boxes: Uint8Array | null;
}

export interface Word {
  readonly text: string;
  readonly edges: readonly number[];
}

const boxScale = 65_535;

const edgesPerBox = 4;

export const withoutMarks = (text: string): string =>
  text.normalize("NFKD").replaceAll(/\p{M}+/gu, "");

export interface Range {
  readonly end: number;
  readonly start: number;
}

const plainStretch = /[\0-\u{7F}]+|[^\0-\u{7F}]/gu;

export const originalRange = (
  original: string,
  { end, start }: Range
): Range => {
  let normalized = 0;
  let from = 0;

  for (const { 0: part, index } of original.matchAll(plainStretch)) {
    const next = normalized + part.normalize("NFKD").length;
    const isPlain = next - normalized === part.length;

    if (start >= normalized && start < next) {
      from = index + (isPlain ? start - normalized : 0);
    }

    if (end <= next) {
      return {
        end: index + (isPlain ? end - normalized : part.length),
        start: from,
      };
    }

    normalized = next;
  }

  return { end: original.length, start: from };
};

export const passageOf = (
  source: Match["source"],
  page: number | null,
  words: readonly Word[]
): Passage => {
  const readable = words.flatMap(({ edges, text }) => {
    const plain = text.normalize("NFKD").replaceAll(/\s+/gu, "");

    return plain === "" ? [] : [{ edges, text: plain }];
  });

  const edges = readable.flatMap((word) =>
    word.edges.map((edge) =>
      Math.round(Math.min(1, Math.max(0, edge)) * boxScale)
    )
  );

  return {
    boxes: new Uint8Array(new Uint16Array(edges).buffer),
    page,
    source,
    text: readable.map(({ text }) => text).join(" "),
  };
};

export const boxAround = (
  { boxes, text }: Passage,
  start: number,
  end: number
): Box | null => {
  if (boxes === null) {
    return null;
  }

  const edges = new Uint16Array(new Uint8Array(boxes).buffer);
  const first = text.slice(0, start).split(" ").length - 1;
  const last = first + text.slice(start, end).split(" ").length;

  const side = (offset: number) =>
    Array.from(
      { length: last - first },
      (_, index) =>
        (edges[(first + index) * edgesPerBox + offset] ?? 0) / boxScale
    );

  const x = Math.min(...side(0));
  const y = Math.min(...side(1));

  return new Box({
    height: Math.max(...side(3)) - y,
    width: Math.max(...side(2)) - x,
    x,
    y,
  });
};
