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
