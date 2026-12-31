import type {
  Item,
  ItemId,
  Match,
  Sender,
  Version,
} from "@carryall/contracts/domain";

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

export interface Entry {
  readonly item: Item;
  readonly match: Match | null;
  readonly place: number | null;
  readonly version: Version;
}

export interface Target {
  readonly item: ItemId;
  readonly place: number | null;
  readonly version: number;
}

export interface DayGroup {
  readonly day: number;
  readonly entries: readonly Entry[];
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

export const entryOf = (item: Item, version: Version): Entry => ({
  item,
  match: null,
  place: null,
  version,
});

export const targetOf = ({ item, place, version }: Entry): Target => ({
  item: item.id,
  place,
  version: version.number,
});

export const isTarget =
  (target: Target | null) =>
  ({ item, place, version }: Entry): boolean =>
    target !== null &&
    item.id === target.item &&
    version.number === target.version &&
    place === target.place;

const passesPlace = (
  { item, version }: Entry,
  filters: Filters,
  oldest: number
): boolean =>
  filters.kept ? item.kept : !item.kept || version.createdAt >= oldest;

export const inView = (
  entries: readonly Entry[],
  filters: Filters,
  oldest: number
): readonly Entry[] =>
  entries.filter(
    (entry) =>
      (filters.addedBy === null || entry.version.addedBy === filters.addedBy) &&
      passesPlace(entry, filters, oldest)
  );

export const recentSince = (now: number): number =>
  now - lifetimeDays * 86_400_000;

export const fromMachine = (
  entries: readonly Entry[],
  from: string | null
): readonly Entry[] =>
  from === null
    ? entries
    : entries.filter(({ version }) => version.from === from);

export const machineTabs = (
  entries: readonly Entry[],
  selected: string | null
): readonly MachineTab[] => {
  const counts = new Map<string, number>();

  if (selected !== null) {
    counts.set(selected, 0);
  }

  for (const { version } of entries) {
    const { from } = version;
    counts.set(from, (counts.get(from) ?? 0) + 1);
  }

  const machines = [...counts].toSorted(([left], [right]) =>
    left.localeCompare(right, "en", { sensitivity: "base" })
  );

  return [
    { count: entries.length, from: null, label: "All machines" },
    ...machines.map(([from, count]) => ({ count, from, label: from })),
  ];
};

export const groupByDay = (
  place: Place,
  entries: readonly Entry[],
  now: number
): readonly DayGroup[] => {
  const today = dayOf(place, now);
  const days = new Map<number, Entry[]>();

  const newestAdded = entries.toSorted(
    (left, right) => right.version.createdAt - left.version.createdAt
  );

  for (const entry of newestAdded) {
    const day = Math.min(today, dayOf(place, entry.version.createdAt));
    const group = days.get(day);

    if (group === undefined) {
      days.set(day, [entry]);
    } else {
      group.push(entry);
    }
  }

  return [...days].map(([day, group]) => ({
    day,
    entries: group,
    name: dayName(place, day, today),
    note: groupNote(
      place,
      group.map(({ version }) => version),
      now
    ),
  }));
};

export const railDays = (
  place: Place,
  groups: readonly DayGroup[],
  kept: boolean,
  now: number
): readonly RailDay[] => {
  const today = dayOf(place, now);

  const counts = new Map(
    groups.map(({ day, entries }) => [day, entries.length])
  );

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
): readonly Item[] =>
  items.filter(
    (item) => item.kind !== "link" && newestVersion(item).fileName === fileName
  );

export const findItem = (
  items: readonly Item[],
  id: ItemId | null
): Item | null => items.find((item) => item.id === id) ?? null;
