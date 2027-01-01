import type { DayGroup, Entry } from "@carryall/client/view/listing";
import { Array } from "effect";

export const gutter = 16;

export const gap = 10;

interface Row {
  readonly index: number;
  readonly key: string;
  readonly length: number;
  readonly offset: number;
  readonly content: DayGroup | Array.NonEmptyReadonlyArray<Entry>;
}

export const galleryLayout = (
  groups: readonly DayGroup[],
  width: number,
  fontScale: number
) => {
  const available = width - 2 * gutter - (groups.length > 1 ? 20 : 0);

  const columns = Math.max(
    1,
    Math.round((available + gap) / (118 * Math.max(1, fontScale)))
  );

  const tileWidth = (available + gap) / columns - gap;
  const pictureHeight = Math.round(tileWidth / 1.38);
  const rowHeight = pictureHeight + Math.ceil(40 * fontScale) + 20;
  const stacked = available < 325 * fontScale;
  const headingHeight = Math.ceil(24 * fontScale) + 20;

  const rows: Row[] = [];
  const headers: number[] = [];
  const offsets: number[] = [];
  let height = 0;

  for (const group of groups) {
    const headerHeight =
      headingHeight +
      (stacked && group.note !== "" ? Math.ceil(20 * fontScale) : 0);

    headers.push(rows.length);
    offsets.push(height);
    rows.push({
      content: group,
      index: rows.length,
      key: `day-${group.day}`,
      length: headerHeight,
      offset: height,
    });
    height += headerHeight;

    for (const entries of Array.chunksOf(group.entries, columns)) {
      rows.push({
        content: entries,
        index: rows.length,
        key: entries[0].item.id,
        length: rowHeight,
        offset: height,
      });
      height += rowHeight;
    }
  }

  return { headers, height, offsets, pictureHeight, rows, stacked, tileWidth };
};

export const dayAt = (offsets: readonly number[], position: number): number => {
  let low = 0;
  let high = offsets.length;

  while (high - low > 1) {
    const middle = Math.floor((high + low) / 2);

    if (Array.getUnsafe(offsets, middle) > position) {
      high = middle;
    } else {
      low = middle;
    }
  }

  return low;
};
