import { DateTime } from "effect";

export interface Place {
  readonly locale: string;
  readonly zone: DateTime.TimeZone;
}

export const dayMillis = 86_400_000;

export const lifetimeDays = 14;

export const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

export const dayOf = (place: Place, at: number): number =>
  Math.floor(
    (at +
      DateTime.zonedOffset(
        DateTime.makeZonedUnsafe(at, { timeZone: place.zone })
      )) /
      dayMillis
  );

const formatDay = (
  place: Place,
  day: number,
  options: Intl.DateTimeFormatOptions
): string =>
  new Intl.DateTimeFormat(place.locale, { ...options, timeZone: "UTC" }).format(
    day * dayMillis
  );

const yearOf = (place: Place, day: number): string =>
  formatDay(place, day, { year: "numeric" });

export const dateName = (
  place: Place,
  day: number,
  today: number,
  month: "long" | "short" = "long"
): string =>
  formatDay(place, day, {
    day: "numeric",
    month,
    ...(yearOf(place, day) !== yearOf(place, today) &&
      Math.abs(today - day) > 180 && { year: "numeric" }),
  });

export const dayName = (place: Place, day: number, today: number): string => {
  if (day >= today) {
    return "Today";
  }

  if (day === today - 1) {
    return "Yesterday";
  }

  return today - day < lifetimeDays
    ? formatDay(place, day, { day: "numeric", month: "long", weekday: "long" })
    : dateName(place, day, today);
};

export const shortDayName = (
  place: Place,
  day: number,
  today: number
): string => {
  if (today - day < 2) {
    return dayName(place, day, today);
  }

  return formatDay(
    place,
    day,
    today - day < lifetimeDays
      ? { day: "numeric", weekday: "short" }
      : { day: "numeric", month: "short" }
  );
};

export const timeAgo = (place: Place, at: number, now: number): string => {
  const minutes = Math.floor((now - at) / 60_000);

  if (minutes < 1) {
    return "Just now";
  }

  if (minutes < 60) {
    return `${minutes} min ago`;
  }

  const today = dayOf(place, now);
  const day = dayOf(place, at);
  const days = today - day;

  if (days === 0) {
    return `${Math.floor(minutes / 60)} h ago`;
  }

  if (days === 1) {
    return "Yesterday";
  }

  return days < lifetimeDays ? `${days} days ago` : dateName(place, day, today);
};
