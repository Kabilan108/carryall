import type { Item, ItemId, Version } from "@carryall/contracts/domain";
import { filePath } from "@carryall/contracts/routes";
import { Effect, Option } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";

import { Carryall } from "../api.ts";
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

interface Automatic {
  readonly filters: Filters;
  readonly id: ItemId;
  readonly words: string;
}

const nothingSelected: Selection = { id: null, version: null };

const textPreviewBytes = 200_000;

const firstLinesBytes = 2048;

const nothingFound: Answer = { hits: [], words: "" };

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

  const listFor = (get: Atom.AtomContext, { hits, words }: Answer) => {
    const known = get(items.listing).items;
    const now = get(items.now);
    const wanted = get(filters);
    const searching = words !== "";

    const inPlace = inView(
      searching
        ? foundFiles(known, hits)
        : known.map((item) => entryOf(item, newestVersion(item))),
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
      rail: railDays(place, groups, wanted.kept, now),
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

  const automatic = Atom.make((get): Automatic | null => {
    const { filters: wanted, groups, words } = get(contents);
    const shown = groups.flatMap((group) => group.entries);
    const previous = Option.getOrNull(get.self<Automatic | null>());

    if (
      previous?.filters === wanted &&
      previous.words === words &&
      shown.some(({ item }) => item.id === previous.id)
    ) {
      return previous;
    }

    const [first] = shown;

    return first ? { filters: wanted, id: first.item.id, words } : null;
  });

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
    const known = get(items.listing).items;
    const picked = get(selection);
    const pickedItem = findItem(known, picked.id);

    if (
      pickedItem === null &&
      picked.id !== null &&
      picked.id === get(opened)
    ) {
      return null;
    }

    const item = pickedItem ?? findItem(known, get(automatic)?.id ?? null);

    if (item === null) {
      return null;
    }

    const entry =
      get(entries).find((each) => each.item.id === item.id) ??
      entryOf(item, newestVersion(item));

    const version =
      pickedItem &&
      item.versions.find(({ number }) => number === picked.version);

    return !version || version.number === entry.version.number
      ? entry
      : entryOf(item, version);
  });

  const panel = Atom.make((get): Entry | null => {
    const entry = get(selected);

    const { failed, pending } = get(contents).search;

    return pending && !failed
      ? Option.getOrNull(get.self<Entry | null>())
      : entry;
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

  const chosenFilters = Atom.writable(
    (get) => get(filters),
    (context, next: Filters) => {
      context.set(filters, next);
      const { id } = context.get(selection);

      if (
        context.get(search.words) !== "" &&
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

  const copyLink = runtime
    .fn<string>()((text) =>
      platform.copy(text).pipe(
        Effect.andThen(notices.announce("Link copied")),
        Effect.catchTag("CopyFailed", () =>
          notices.complain("This browser didn’t allow copying")
        )
      )
    )
    .pipe(Atom.keepAlive);

  const device = runtime.atom(
    Effect.gen(function* device() {
      const { system } = yield* Carryall;
      const status = yield* system.status();

      return status.device;
    })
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
  const firstLines = startOf(firstLinesBytes);

  return {
    ...items,
    ...transfers,
    contents,
    copyLink,
    deleting,
    device,
    filters: chosenFilters,
    firstLines,
    notice: notices.notice,
    noticeExpiry: notices.expiry,
    onScreen,
    openItem,
    openPlace,
    origin,
    panel,
    place,
    query: setQuery,
    selected,
    selection,
    textPreview,
    textPreviewBytes,
  };
};

export type App = ReturnType<typeof createApp>;
