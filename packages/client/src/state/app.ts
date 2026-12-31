import type { Item, ItemId } from "@carryall/contracts/domain";
import { filePath } from "@carryall/contracts/routes";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";

import { Carryall } from "../api.ts";
import { newestVersion } from "../view/files.ts";
import type { Filters } from "../view/listing.ts";
import {
  findItem,
  fromMachine,
  groupByDay,
  inView,
  machineTabs,
  noFilters,
  railDays,
  recentSince,
} from "../view/listing.ts";
import type { Found } from "../view/search.ts";
import { foundFiles, foundPlaces } from "../view/search.ts";
import { createItems } from "./items.ts";
import { createNotices } from "./notices.ts";
import type { Platform } from "./platform.ts";
import { createSearch } from "./search.ts";
import { createTransfers } from "./transfers.ts";

export interface Selection {
  readonly id: ItemId | null;
  readonly version: number | null;
}

const nothingSelected: Selection = { id: null, version: null };

const textPreviewBytes = 200_000;

export const createApp = (platform: Platform) => {
  const { origin, place } = platform;
  const runtime = Atom.runtime(platform.layer);
  const notices = createNotices(runtime);
  const items = createItems(runtime, notices);
  const search = createSearch(runtime, items);
  const transfers = createTransfers(runtime, platform, items, notices);

  const filters = Atom.make<Filters>(noFilters).pipe(Atom.keepAlive);
  const selection = Atom.make(nothingSelected).pipe(Atom.keepAlive);

  const contents = Atom.make((get) => {
    const known = get(items.listing).items;
    const now = get(items.now);
    const wanted = get(filters);
    const words = get(search.words);
    const searching = words !== "";
    const answer = get(search.answer);

    const { hits, words: answered } = AsyncResult.getOrElse(answer, () => ({
      hits: [],
      words: "",
    }));

    const found = searching ? foundFiles(known, hits) : [];

    const inPlace = inView(
      searching ? found.map(({ item }) => item) : known,
      wanted,
      searching ? 0 : recentSince(now)
    );

    const shown = fromMachine(inPlace, wanted.from);
    const groups = groupByDay(place, shown, now);
    const shownIds = new Set(shown.map(({ id }) => id));

    return {
      found: new Map<ItemId, Found>(found.map((each) => [each.item.id, each])),
      groups,
      places: searching
        ? foundPlaces(shown, hits).filter(({ item }) => shownIds.has(item.id))
        : [],
      rail: railDays(place, groups, wanted.kept, now),
      search: {
        failed: searching && AsyncResult.isFailure(answer),
        pending: searching && answered !== words,
        words,
      },
      tabs: machineTabs(inPlace, wanted.from),
      total: shown.length,
    };
  });

  const selected = Atom.make((get) => {
    const { id, version } = get(selection);
    const { found, groups } = get(contents);

    const item: Item | null =
      id === null
        ? (groups[0]?.items[0] ?? null)
        : findItem(get(items.listing).items, id);

    if (item === null) {
      return null;
    }

    const match = found.get(item.id) ?? null;
    const wanted = version ?? match?.version.number;

    return {
      item,
      match: match?.match ?? null,
      version:
        item.versions.find(({ number }) => number === wanted) ??
        newestVersion(item),
    };
  });

  const setQuery = Atom.writable(
    (get) => get(search.query),
    (context, query: string) => {
      context.set(search.query, query);
      context.set(selection, nothingSelected);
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

  const textOf = Atom.family((path: string) =>
    runtime.atom(
      HttpClient.execute(
        HttpClientRequest.get(`${origin}${path}`).pipe(
          HttpClientRequest.setHeader(
            "range",
            `bytes=0-${textPreviewBytes - 1}`
          )
        )
      ).pipe(
        Effect.flatMap((response) => response.text),
        Effect.timeout("20 seconds")
      )
    )
  );

  const textPreview = (version: Item["versions"][number]) =>
    textOf(filePath(version.sha256, version.fileName));

  return {
    ...items,
    ...transfers,
    contents,
    copyLink,
    device,
    filters,
    notice: notices.notice,
    noticeExpiry: notices.expiry,
    openPlace,
    origin,
    place,
    query: setQuery,
    selected,
    selection,
    textPreview,
    textPreviewBytes,
  };
};

export type App = ReturnType<typeof createApp>;
