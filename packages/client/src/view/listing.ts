import type { Item, ItemId, Sender } from "@carryall/contracts/domain";

import type { Place } from "./days.ts";
import { dayName, dayOf, lifetimeDays, plural, shortDayName } from "./days.ts";
import { groupNote } from "./expiry.ts";
import { newestVersion } from "./files.ts";

export interface Filters {
  readonly addedBy: Sender | null;
  readonly from: string | null;
  readonly kept: boolean;
}

export const noFilters: Filters = { addedBy: null, from: null, kept: false };

export interface MachineTab {
  readonly count: number;
  readonly from: string | null;
  readonly label: string;
}

export interface DayGroup {
  readonly day: number;
  readonly items: readonly Item[];
  readonly name: string;
  readonly note: string;
}

export interface RailDay {
  readonly count: number;
  readonly day: number;
  readonly label: string;
  readonly name: string;
  readonly shortName: string;
}

const passesSender = (item: Item, filters: Filters): boolean =>
  filters.addedBy === null || newestVersion(item).addedBy === filters.addedBy;

const passesPlace = (item: Item, filters: Filters, oldest: number): boolean =>
  filters.kept
    ? item.kept
    : !item.kept || newestVersion(item).createdAt >= oldest;

export const inView = (
  items: readonly Item[],
  filters: Filters,
  oldest: number
): readonly Item[] =>
  items.filter(
    (item) => passesSender(item, filters) && passesPlace(item, filters, oldest)
  );

export const recentSince = (now: number): number =>
  now - lifetimeDays * 86_400_000;

export const fromMachine = (
  items: readonly Item[],
  from: string | null
): readonly Item[] =>
  from === null
    ? items
    : items.filter((item) => newestVersion(item).from === from);

export const machineTabs = (
  items: readonly Item[],
  selected: string | null
): readonly MachineTab[] => {
  const counts = new Map<string, number>();

  if (selected !== null) {
    counts.set(selected, 0);
  }

  for (const item of items) {
    const { from } = newestVersion(item);
    counts.set(from, (counts.get(from) ?? 0) + 1);
  }

  const machines = [...counts].toSorted(([left], [right]) =>
    left.localeCompare(right, "en", { sensitivity: "base" })
  );

  return [
    { count: items.length, from: null, label: "All machines" },
    ...machines.map(([from, count]) => ({ count, from, label: from })),
  ];
};

export const groupByDay = (
  place: Place,
  items: readonly Item[],
  now: number
): readonly DayGroup[] => {
  const today = dayOf(place, now);
  const days = new Map<number, Item[]>();

  const newestAdded = items.toSorted(
    (left, right) =>
      newestVersion(right).createdAt - newestVersion(left).createdAt
  );

  for (const item of newestAdded) {
    const day = Math.min(today, dayOf(place, newestVersion(item).createdAt));
    const group = days.get(day);

    if (group === undefined) {
      days.set(day, [item]);
    } else {
      group.push(item);
    }
  }

  return [...days].map(([day, group]) => ({
    day,
    items: group,
    name: dayName(place, day, today),
    note: groupNote(place, group, now),
  }));
};

export const railDays = (
  place: Place,
  groups: readonly DayGroup[],
  kept: boolean,
  now: number
): readonly RailDay[] => {
  const today = dayOf(place, now);
  const counts = new Map(groups.map(({ day, items }) => [day, items.length]));

  if (!kept) {
    for (let age = 0; age < lifetimeDays; age += 1) {
      counts.set(today - age, counts.get(today - age) ?? 0);
    }
  }

  return [...counts]
    .toSorted(([left], [right]) => right - left)
    .map(([day, count]) => {
      const name = dayName(place, day, today);

      return {
        count,
        day,
        label: `${name}, ${plural(count, "file")}`,
        name,
        shortName: shortDayName(place, day, today),
      };
    });
};

export const sameName = (
  items: readonly Item[],
  fileName: string
): Item | null =>
  items.find(
    (item) => item.kind !== "link" && newestVersion(item).fileName === fileName
  ) ?? null;

export const findItem = (
  items: readonly Item[],
  id: ItemId | null
): Item | null => items.find((item) => item.id === id) ?? null;
