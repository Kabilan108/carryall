import type { Item, Version } from "@carryall/contracts/domain";

import type { Place } from "./days.ts";
import { dateName, dayOf, plural } from "./days.ts";
import { hasVersions, newestVersion } from "./files.ts";

const daysLeft = (place: Place, expiresAt: number, now: number): number =>
  Math.max(0, dayOf(place, expiresAt) - dayOf(place, now));

const inDays = (days: number): string =>
  days === 0 ? "today" : `in ${plural(days, "day")}`;

export const keepNote = (
  place: Place,
  item: Item,
  version: Version,
  now: number
): string => {
  if (version.expiresAt === null) {
    return item.versions.length > 1
      ? "All versions stay until you delete them"
      : "Stays until you delete it";
  }

  const days = daysLeft(place, version.expiresAt, now);

  const subject = hasVersions(item)
    ? `Version ${version.number} deletes`
    : "Deletes";

  return days === 0
    ? `${subject} today`
    : `${subject} on ${dateName(place, dayOf(place, version.expiresAt), dayOf(place, now))}, ${inDays(days)}`;
};

export const versionNote = (
  place: Place,
  version: Version,
  now: number
): string => {
  if (version.expiresAt === null) {
    return "Kept";
  }

  const days = daysLeft(place, version.expiresAt, now);

  return days === 0 ? "Last day" : `${plural(days, "day")} left`;
};

export const versionDate = (
  place: Place,
  version: Version,
  now: number
): string =>
  version.expiresAt === null
    ? "Kept"
    : `Deletes on ${dateName(place, dayOf(place, version.expiresAt), dayOf(place, now))}`;

export const groupNote = (
  place: Place,
  items: readonly Item[],
  now: number
): string => {
  const expiries = new Set<number>();

  for (const item of items) {
    const { expiresAt } = newestVersion(item);

    if (expiresAt !== null) {
      expiries.add(dayOf(place, expiresAt));
    }
  }

  const [day] = expiries;

  if (day === undefined || expiries.size > 1) {
    return "";
  }

  const today = dayOf(place, now);
  const days = Math.max(0, day - today);

  return days <= 7
    ? `Deletes ${inDays(days)}`
    : `Deletes on ${dateName(place, day, today)}`;
};
