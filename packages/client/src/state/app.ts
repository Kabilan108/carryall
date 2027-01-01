import type { Item, ItemId, Status, Version } from "@carryall/contracts/domain";
import { filePath } from "@carryall/contracts/routes";
import { Effect, Schedule } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";

import { Carryall } from "../api.ts";
import { dayOf } from "../view/days.ts";
import { newestVersion } from "../view/files.ts";
import type { Entry, Filters } from "../view/listing.ts";
import {
  entryOf,
  findItem,
  fromMachine,
  groupByDay,
  inView,
  machineTabs,
  noFilters,
  railDays,
  recentSince,
} from "../view/listing.ts";
import { foundFiles, foundPlaces } from "../view/search.ts";
import { createItems } from "./items.ts";
import { createNotices } from "./notices.ts";
import type { Platform } from "./platform.ts";
import type { Answer } from "./search.ts";
import { createSearch } from "./search.ts";
import { createTransfers } from "./transfers.ts";
import { createUpdates } from "./updates.ts";

export interface Selection {
  readonly id: ItemId | null;
  readonly version: number | null;
}

export interface Chosen {
  readonly item: Item;
  readonly version: Version;
}

export interface Opening {
  readonly id: ItemId | null;
  readonly previewing: boolean;
}

export interface ShownText {
  readonly partial: boolean;
  readonly text: string;
}

export interface TextSpot {
  readonly id: ItemId;
  readonly number: number;
  readonly words: string;
}

interface DatedItems {
  readonly known: readonly Item[];
  readonly now: number;
  readonly recentCount: number;
  readonly today: number;
}

const nothingSelected: Selection = { id: null, version: null };

const textPreviewBytes = 200_000;

const firstLinesBytes = 2048;

const noKinds: Status["deviceKinds"] = {};

const nothingFound: Answer = { hits: [], words: "" };

const newestEntries = (known: readonly Item[]): readonly Entry[] =>
  known.map((item) => entryOf(item, newestVersion(item)));

export const createApp = (platform: Platform) => {
  const { origin, place } = platform;
  const runtime = Atom.runtime(platform.layer);
  const notices = createNotices(runtime);
  const items = createItems(runtime, notices, platform.active);
  const search = createSearch(runtime, items);
  const filters = Atom.make<Filters>(noFilters).pipe(Atom.keepAlive);
  const selection = Atom.make(nothingSelected).pipe(Atom.keepAlive);

  const transfers = createTransfers(
    runtime,
    platform,
    items,
    notices,
    selection
  );

  const dated = Atom.make((get): DatedItems => {
    const known = get(items.listing).items;
    const now = get(items.now);

    return {
      known,
      now,
      recentCount: inView(newestEntries(known), noFilters, recentSince(now))
        .length,
      today: dayOf(place, now),
    };
  }).pipe(
    Atom.withEquality<DatedItems>(
      (before, after) =>
        before.known === after.known &&
        before.recentCount === after.recentCount &&
        before.today === after.today
    )
  );

  const listFor = (get: Atom.AtomContext, { hits, words }: Answer) => {
    const { known, now } = get(dated);
    const wanted = get(filters);
    const searching = words !== "";

    const inPlace = inView(
      searching ? foundFiles(known, hits) : newestEntries(known),
      wanted,
      searching ? 0 : recentSince(now)
    );

    const shown = fromMachine(inPlace, wanted.from);
    const groups = groupByDay(place, shown, now);

    return {
      filters: wanted,
      groups,
      places: foundPlaces(
        shown.map(({ item }) => item),
        hits
      ),
      rail: railDays(place, groups, now),
      tabs: machineTabs(inPlace, wanted.from),
      total: shown.length,
      words,
    };
  };

  const latest = Atom.make((get) =>
    AsyncResult.getOrElse(get(search.answer), () => nothingFound)
  );

  const contents = Atom.make((get) => {
    const words = get(search.words);
    const known = get(latest);
    const answered = words === "" || known.words === words;

    return {
      ...listFor(get, { hits: answered ? known.hits : [], words }),
      search: {
        failed: words !== "" && AsyncResult.isFailure(get(search.answer)),
        pending: !answered,
        words,
      },
    };
  });

  const onScreen = Atom.make((get) => {
    const current = get(contents);

    if (current.search.pending && !current.search.failed) {
      const { places: _, ...earlier } = listFor(get, get(latest));

      if (earlier.groups.length > 0) {
        return { ...earlier, waiting: true };
      }
    }

    const { places: _, search: __, ...rest } = current;

    return { ...rest, waiting: false };
  });

  const entries = Atom.make((get) =>
    get(contents).groups.flatMap((group) => group.entries)
  );

  const opened = Atom.make<ItemId | null>(null).pipe(Atom.keepAlive);

  const openItem = Atom.writable(
    (get) => get(opened),
    (context, { id, previewing }: Opening) => {
      if (previewing) {
        return;
      }

      context.set(opened, id);

      if (id !== null && context.get(selection).id !== id) {
        context.set(selection, { id, version: null });
      }
    }
  );

  const selected = Atom.make((get): Entry | null => {
    const picked = get(selection);
    const item = findItem(get(items.listing).items, picked.id);

    if (item === null) {
      return null;
    }

    const entry =
      get(entries).find((each) => each.item.id === item.id) ??
      entryOf(item, newestVersion(item));

    const version = item.versions.find(
      ({ number }) => number === picked.version
    );

    return !version || version.number === entry.version.number
      ? entry
      : entryOf(item, version);
  });

  const asked = Atom.make<Chosen | null>(null).pipe(Atom.keepAlive);

  const deleting = Atom.writable(
    (get) => {
      const target = get(asked);
      const item = findItem(get(items.listing).items, target?.item.id ?? null);

      return item?.versions.some(
        ({ number }) => number === target?.version.number
      ) === true
        ? target
        : null;
    },
    (context, target: Chosen | null) => {
      context.set(asked, target);
    }
  );

  const setQuery = Atom.writable(
    (get) => get(search.query),
    (context, query: string) => {
      context.set(search.query, query);
      context.set(selection, nothingSelected);
    }
  );

  const endSearch = Atom.writable(
    () => null,
    (context, _: null) => {
      context.set(search.query, "");
    }
  );

  const chosenFilters = Atom.writable(
    (get) => get(filters),
    (context, next: Filters) => {
      context.set(filters, next);
      const { id } = context.get(selection);

      if (
        id !== null &&
        !context.get(entries).some(({ item }) => item.id === id)
      ) {
        context.set(selection, nothingSelected);
        context.set(opened, null);
      }
    }
  );

  const openPlace = Atom.writable(
    (get) => get(filters).kept,
    (context, kept: boolean) => {
      context.set(filters, { ...noFilters, kept });
      context.set(search.query, "");
      context.set(selection, nothingSelected);
    }
  );

  const copying = (text: string, done: string) =>
    platform.copy(text).pipe(
      Effect.andThen(notices.announce(done)),
      Effect.catchTag("CopyFailed", () =>
        notices.complain("This browser didn’t allow copying")
      )
    );

  const copyLink = runtime
    .fn<string>()((text) => copying(text, "Link copied"))
    .pipe(Atom.keepAlive);

  const copyText = runtime
    .fn<ShownText>()(({ partial, text }) =>
      copying(text, partial ? "Copied the part shown" : "Text copied")
    )
    .pipe(Atom.keepAlive);

  const status = runtime.atom(
    Effect.gen(function* status() {
      const { system } = yield* Carryall;

      return yield* system.status();
    }).pipe(Effect.retry(Schedule.spaced("5 seconds")))
  );

  const device = Atom.make((get) =>
    AsyncResult.map(get(status), (known) => known.device)
  );

  const deviceKinds = Atom.make((get) =>
    AsyncResult.getOrElse(
      AsyncResult.map(get(status), (known) => known.deviceKinds),
      () => noKinds
    )
  );

  const startOf = (bytes: number) => {
    const readStart = Atom.family((path: string) =>
      runtime
        .atom(
          HttpClient.execute(
            HttpClientRequest.get(`${origin}${path}`).pipe(
              HttpClientRequest.setHeader("range", `bytes=0-${bytes - 1}`)
            )
          ).pipe(
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.flatMap((response) => response.text),
            Effect.timeout("20 seconds")
          )
        )
        .pipe(Atom.setIdleTTL("5 minutes"))
    );

    return ({ fileName, sha256 }: Version) =>
      readStart(filePath(sha256, fileName));
  };

  const textPreview = startOf(textPreviewBytes);

  const contentsOf = Atom.family(
    ({ id, number }: Pick<TextSpot, "id" | "number">) =>
      runtime
        .atom(
          Effect.gen(function* readContents() {
            const { items: api } = yield* Carryall;

            return yield* api.contents({ params: { id, number } });
          })
        )
        .pipe(Atom.setIdleTTL("5 minutes"))
  );

  const foundText = Atom.family(({ id, number, words }: TextSpot) =>
    runtime
      .atom(
        Effect.gen(function* readAround() {
          const { items: api } = yield* Carryall;

          return yield* api.foundText({
            params: { id, number },
            query: { q: words },
          });
        })
      )
      .pipe(Atom.setIdleTTL("5 minutes"))
  );

  const firstLines = startOf(firstLinesBytes);

  return {
    ...items,
    ...transfers,
    ...createUpdates(runtime, items, origin),
    contents,
    contentsOf,
    copyLink,
    copyText,
    deleting,
    device,
    deviceKinds,
    endSearch,
    filters: chosenFilters,
    firstLines,
    foundText,
    notice: notices.notice,
    noticeExpiry: notices.expiry,
    onScreen,
    openItem,
    openPlace,
    origin,
    place,
    query: setQuery,
    searchAnswer: search.answer,
    selected,
    selection,
    textPreview,
    textPreviewBytes,
  };
};

export type App = ReturnType<typeof createApp>;
