import type { Size } from "@carryall/client/view/crop";
import type { Entry } from "@carryall/client/view/listing";
import type { Match } from "@carryall/contracts/domain";

export const pageMatch = (
  { item, version, match }: Entry,
  places: readonly Entry[],
  page: number
): Match | null => {
  if (!match || match.page === null || match.page === page) {
    return match;
  }

  return (
    places.find(
      (each) =>
        each.item.id === item.id &&
        each.version.number === version.number &&
        each.match?.page === page
    )?.match ?? null
  );
};

export const matchCenter = (
  lines: readonly {
    readonly text: string;
    readonly y: number;
    readonly height: number;
  }[],
  before: number
): number => {
  let start = 0;

  for (const line of lines) {
    start += line.text.length;

    if (start > before) {
      return line.y + line.height / 2;
    }
  }

  return 0;
};

export const isZoomed = (scale: number): boolean => {
  "worklet";

  return scale > 1.01;
};

export const isVisible = ({ width, height }: Size): boolean =>
  width > 0 && height > 0;

export const resized = <Current extends Size | null>(
  current: Current,
  { width, height }: Size
): Current | Size =>
  !isVisible({ width, height }) ||
  (current?.width === width && current.height === height)
    ? current
    : { width, height };

export interface Chunk {
  readonly start: number;
  readonly text: string;
}

export const chunkLength = 2000;

export const chunkLines = 100;

const lineBreak = (text: string): number => {
  let at = -1;

  for (let line = 0; line < chunkLines; line += 1) {
    const next = text.indexOf("\n", at + 1);

    if (next === -1) {
      return text.length > chunkLength ? at : -1;
    }

    at = next;
  }

  return at;
};

const wordBreak = (text: string): number => {
  const space = text.lastIndexOf(" ", chunkLength - 1) + 1;

  if (space > chunkLength / 2) {
    return space;
  }

  return /[\uD800-\uDBFF]/u.test(text.charAt(chunkLength - 1))
    ? chunkLength - 1
    : chunkLength;
};

export const chunksOf = (text: string): readonly Chunk[] => {
  const chunks: Chunk[] = [];
  let start = 0;

  while (start < text.length) {
    const ahead = text.slice(start, start + chunkLength + 1);
    const line = lineBreak(ahead);

    if (line === -1) {
      const end = ahead.length > chunkLength ? wordBreak(ahead) : ahead.length;

      chunks.push({ start, text: ahead.slice(0, end) });
      start += end;
    } else {
      chunks.push({ start, text: ahead.slice(0, line) });
      start += line + 1;
    }
  }

  return chunks;
};

export const chunkAt = (chunks: readonly Chunk[], position: number): number =>
  chunks.findLastIndex(({ start }) => start <= position);
