import {
  Item,
  ItemId,
  Match,
  SearchHit,
  Sha256,
  Version,
} from "@carryall/contracts/domain";
import { assert, describe, it } from "@effect/vitest";
import { Clock, DateTime, Effect, Layer, Option } from "effect";
import {
  HttpClient,
  HttpClientResponse,
  HttpServerResponse,
} from "effect/http";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { TestClock } from "effect/testing";

import type { SendRange } from "../uploader.ts";
import { TransferFailed } from "../uploader.ts";
import { noFilters } from "../view/listing.ts";
import { createApp } from "./app.ts";
import { MemoryServer } from "./memory-server.ts";
import type { LocalFile } from "./platform.ts";
import { CopyFailed } from "./platform.ts";

const now = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-24T14:32:00Z"));

const fileItem = (id: string, fileName: string, daysAgo = 0): Item => {
  const createdAt = now - daysAgo * 86_400_000 - 60_000;

  return new Item({
    alias: null,
    createdAt,
    id: ItemId.make(id),
    kept: false,
    kind: "file",
    name: fileName,
    updatedAt: createdAt,
    url: null,
    versions: [
      new Version({
        addedBy: "agent",
        createdAt,
        expiresAt: createdAt + 14 * 86_400_000,
        fileName,
        folder: false,
        from: "sietch",
        mediaType: "text/plain",
        number: 1,
        pageCount: null,
        seconds: null,
        sha256: Sha256.make("a".repeat(64)),
        size: 10,
        thumbnail: "none",
      }),
    ],
  });
};

const withVersions = (
  { versions: [first], ...item }: Item,
  ...changes: readonly Partial<Version>[]
): Item => {
  const more = changes.map((change) => {
    const { ...fields } = first;

    return new Version({ ...fields, ...change });
  });

  return new Item({ ...item, versions: [first, ...more] });
};

const file = (fileName: string, send: SendRange): LocalFile => ({
  fileName,
  mediaType: "text/plain",
  send,
  size: 10,
});

const start = Effect.fnUntraced(function* start(
  items: readonly Item[],
  copy: (text: string) => Effect.Effect<void, CopyFailed> = () => Effect.void,
  options?: { readonly active: boolean }
) {
  yield* TestClock.setTime(now);
  const server = new MemoryServer("jacurutu");
  server.change(items);
  const clock = yield* Clock.Clock;

  const http = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        HttpServerResponse.toWeb(
          HttpServerResponse.text(`${request.url} ${request.headers.range}`)
        )
      )
    )
  );

  const sends: SendRange = ({ end, onProgress, path }) =>
    Effect.sync(() => {
      const upload = server.uploads.get(path.split("/")[3] ?? "");

      if (upload) {
        upload.offset = end;
      }

      onProgress(end);
    });

  const app = createApp({
    active: options?.active ?? true,
    copy,
    layer: Layer.mergeAll(
      server.client,
      Layer.succeed(HttpClient.HttpClient, http)
    ).pipe(Layer.provideMerge(Layer.succeed(Clock.Clock, clock))),
    origin: "http://carryall",
    place: { locale: "en-GB", zone: DateTime.zoneMakeNamedUnsafe("UTC") },
    textFile: (fileName) => file(fileName, sends),
  });

  const registry = AtomRegistry.make();

  registry.mount(app.polling);
  registry.mount(app.contents);
  registry.mount(app.selected);
  registry.mount(app.noticeExpiry);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      registry.dispose();
    })
  );

  yield* TestClock.adjust("1 millis");

  const names = () =>
    registry
      .get(app.contents)
      .groups.flatMap((group) => group.entries.map(({ item }) => item.name));

  return { app, names, registry, sends, server };
});

const watch = ({ app, registry }: Effect.Success<ReturnType<typeof start>>) => {
  const changes = { contents: 0, now: 0, onScreen: 0 };

  registry.subscribe(app.contents, () => {
    changes.contents += 1;
  });
  registry.subscribe(app.now, () => {
    changes.now += 1;
  });
  registry.subscribe(app.onScreen, () => {
    changes.onScreen += 1;
  });

  return changes;
};

describe("item list", () => {
  it.effect("polls, and keeps the list while nothing changes", () =>
    Effect.gen(function* test() {
      const { app, names, registry, server } = yield* start([
        fileItem("a", "a.txt"),
      ]);

      const before = registry.get(app.listing);
      yield* TestClock.adjust("2 seconds");

      assert.strictEqual(server.lists, 2);
      assert.strictEqual(registry.get(app.listing), before);

      server.change([fileItem("b", "b.txt"), fileItem("a", "a.txt")]);
      yield* TestClock.adjust("2 seconds");

      assert.deepStrictEqual(names(), ["b.txt", "a.txt"]);
    })
  );

  it.effect("keeps showing files while the server is away", () =>
    Effect.gen(function* test() {
      const { app, names, registry, server } = yield* start([
        fileItem("a", "a.txt"),
      ]);

      server.refusing = "This device is not allowed";
      yield* TestClock.adjust("2 seconds");

      assert.strictEqual(
        registry.get(app.listing).problem,
        "This device is not allowed"
      );
      assert.deepStrictEqual(names(), ["a.txt"]);

      server.refusing = null;
      yield* TestClock.adjust("2 seconds");

      assert.isNull(registry.get(app.listing).problem);
    })
  );

  it.effect("stops polling in the background and catches up on return", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([]);
      registry.set(app.active, false);
      yield* TestClock.adjust("1 minute");
      const listed = server.lists;
      registry.set(app.active, true);
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(listed, 1);
      assert.strictEqual(server.lists, 2);
    })
  );

  it.effect("moves files to the next day as time passes", () =>
    Effect.gen(function* test() {
      const { app, registry } = yield* start([fileItem("a", "a.txt")]);
      registry.set(app.active, false);
      yield* TestClock.adjust("10 hours");
      registry.set(app.active, true);
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(
        registry.get(app.contents).groups[0]?.name,
        "Yesterday"
      );
    })
  );
});

describe("as the clock ticks", () => {
  const lifetime = 14 * 86_400_000;

  it.effect("leaves an unchanged list alone", () =>
    Effect.gen(function* test() {
      const started = yield* start([
        fileItem("a", "a.txt"),
        fileItem("b", "b.txt", 3),
      ]);

      const { app, registry, server } = started;
      const changes = watch(started);
      const contents = registry.get(app.contents);
      const onScreen = registry.get(app.onScreen);

      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(changes, { contents: 0, now: 1, onScreen: 0 });

      server.refusing = "This device is not allowed";
      yield* TestClock.adjust("10 seconds");
      assert.isNotNull(registry.get(app.listing).problem);
      server.refusing = null;
      yield* TestClock.adjust("10 seconds");

      assert.deepStrictEqual(changes, { contents: 0, now: 3, onScreen: 0 });
      assert.strictEqual(registry.get(app.contents), contents);
      assert.strictEqual(registry.get(app.onScreen), onScreen);
    })
  );

  it.effect("renames days and deletion notes at local midnight", () =>
    Effect.gen(function* test() {
      const started = yield* start([
        fileItem("new", "new.txt"),
        fileItem("old", "old.txt", 7),
      ]);

      const { app, registry } = started;
      const changes = watch(started);

      const shown = () => {
        const { groups, rail } = registry.get(app.onScreen);

        return groups.map(({ name, note }, index) => [
          name,
          note,
          rail[index]?.shortName,
        ]);
      };

      const before = [
        ["Today", "Deletes on 7 January", "Today"],
        ["Thursday 17 December", "Deletes in 7 days", "Thu 17"],
      ];

      assert.deepStrictEqual(shown(), before);
      registry.set(app.active, false);
      yield* TestClock.setTime(Date.UTC(2026, 11, 24, 23, 59, 50));
      registry.set(app.active, true);
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(changes.onScreen, 0);
      assert.deepStrictEqual(shown(), before);

      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(changes.onScreen, 1);
      assert.deepStrictEqual(shown(), [
        ["Yesterday", "Deletes on 7 January", "Yesterday"],
        ["Thursday 17 December", "Deletes in 6 days", "Thu 17"],
      ]);
    })
  );

  it.effect("drops a kept file from Recent when its 14 days are over", () =>
    Effect.gen(function* test() {
      const addedAt = now - lifetime + 30_000;
      const old = fileItem("old", "old.txt", 20);
      const aging = withVersions(old, { createdAt: addedAt, number: 2 });
      const { ...fields } = aging;
      const kept = new Item({ ...fields, id: ItemId.make("kept"), kept: true });

      const started = yield* start([fileItem("new", "new.txt"), aging, kept]);

      const { app, registry } = started;
      const changes = watch(started);

      const ids = () =>
        registry
          .get(app.onScreen)
          .groups.flatMap(({ entries }) => entries.map(({ item }) => item.id));

      yield* TestClock.adjust("30 seconds");
      assert.deepStrictEqual(ids(), ["new", "old", "kept"]);
      assert.strictEqual(changes.onScreen, 0);

      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(ids(), ["new", "old"]);
      assert.strictEqual(registry.get(app.onScreen).tabs[0]?.count, 2);
      assert.strictEqual(changes.onScreen, 1);

      registry.set(app.filters, { ...noFilters, kept: true });
      assert.deepStrictEqual(ids(), ["kept"]);
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(changes.onScreen, 2);

      registry.set(app.filters, { ...noFilters, from: "sietch" });
      assert.deepStrictEqual(ids(), ["new", "old"]);
    })
  );

  it.effect("shows a new version when the number of files is the same", () =>
    Effect.gen(function* test() {
      const koma = fileItem("koma", "koma.txt");
      const started = yield* start([koma]);
      const { app, registry, server } = started;
      const changes = watch(started);
      registry.set(app.selection, { id: koma.id, version: null });
      yield* TestClock.adjust("10 seconds");

      server.change([withVersions(koma, { number: 2, size: 20 })]);
      yield* TestClock.adjust("2 seconds");

      const [group] = registry.get(app.onScreen).groups;
      assert.strictEqual(group?.entries[0]?.version.size, 20);
      assert.strictEqual(registry.get(app.selected)?.version.number, 2);
      assert.strictEqual(changes.onScreen, 1);

      registry.set(app.selection, { id: koma.id, version: 1 });
      const picked = registry.get(app.selected);
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(picked?.version.number, 1);
      assert.strictEqual(registry.get(app.selected), picked);
    })
  );
});

describe("selection", () => {
  it.effect(
    "stays empty until a file is picked, and notices a missing one",
    () =>
      Effect.gen(function* test() {
        const { app, registry } = yield* start([
          fileItem("old", "old.txt", 2),
          fileItem("new", "new.txt"),
        ]);

        assert.isNull(registry.get(app.selected));

        registry.set(app.selection, { id: ItemId.make("old"), version: null });
        assert.strictEqual(registry.get(app.selected)?.item.name, "old.txt");

        registry.set(app.openItem, {
          id: ItemId.make("gone"),
          previewing: false,
        });
        assert.isNull(registry.get(app.selected));

        registry.set(app.openItem, { id: null, previewing: false });
        assert.isNull(registry.get(app.selected));
      })
  );
});

describe("while the list changes", () => {
  const older = fileItem("older", "older.txt", 1);
  const newer = fileItem("newer", "newer.txt");

  it.effect("keeps the picked file until it is filtered out or deleted", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([older]);
      const shown = () => registry.get(app.selected)?.item.id;

      registry.set(app.selection, { id: older.id, version: null });
      server.change([newer, older]);
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(shown(), older.id);

      registry.set(app.filters, { ...noFilters, from: "sietch" });
      assert.strictEqual(shown(), older.id);

      registry.set(app.filters, { ...noFilters, from: "iPad" });
      assert.isUndefined(shown());

      registry.set(app.filters, noFilters);
      registry.set(app.selection, { id: older.id, version: null });
      server.change([newer]);
      yield* TestClock.adjust("2 seconds");
      assert.isUndefined(shown());
    })
  );

  it.effect("keeps the chosen version when its file is opened and closed", () =>
    Effect.gen(function* test() {
      const koma = withVersions(older, { number: 2 });
      const { app, registry } = yield* start([newer, koma]);
      const shown = () => registry.get(app.selected)?.version.number;

      registry.set(app.selection, { id: koma.id, version: 1 });
      registry.set(app.openItem, { id: koma.id, previewing: false });
      assert.strictEqual(shown(), 1);

      registry.set(app.openItem, { id: null, previewing: false });
      assert.strictEqual(shown(), 1);
      assert.strictEqual(registry.get(app.selected)?.item.id, koma.id);
    })
  );

  it.effect("keeps the chosen version while another file is previewed", () =>
    Effect.gen(function* test() {
      const koma = withVersions(older, { number: 2 });
      const { app, registry } = yield* start([newer, koma]);
      const shown = registry.get(app.openItem);
      assert.isNull(shown);

      registry.set(app.openItem, { id: koma.id, previewing: false });
      registry.set(app.selection, { id: koma.id, version: 1 });
      registry.set(app.openItem, { id: newer.id, previewing: true });
      registry.set(app.openItem, { id: koma.id, previewing: false });

      assert.strictEqual(registry.get(app.selected)?.item.id, koma.id);
      assert.strictEqual(registry.get(app.selected)?.version.number, 1);
    })
  );

  it.effect("deletes the file that was asked about", () =>
    Effect.gen(function* test() {
      const { app, names, registry, server } = yield* start([older]);
      registry.set(app.deleting, { item: older, version: older.versions[0] });

      server.change([newer, older]);
      registry.set(app.selection, { id: newer.id, version: null });
      yield* TestClock.adjust("2 seconds");
      const target = registry.get(app.deleting);
      assert.strictEqual(target?.item.id, older.id);

      if (target) {
        registry.set(app.remove, { item: target.item, version: null });
      }

      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(names(), ["newer.txt"]);
      assert.isNull(registry.get(app.deleting));
    })
  );

  it.effect("stops asking when that version is gone", () =>
    Effect.gen(function* test() {
      const koma = withVersions(older, { number: 2 });
      const { app, registry, server } = yield* start([koma]);
      registry.set(app.deleting, { item: koma, version: koma.versions[0] });

      server.change([withVersions(older)]);
      yield* TestClock.adjust("2 seconds");
      assert.isNotNull(registry.get(app.deleting));

      const { ...fields } = koma;
      const second = koma.versions[1] ?? koma.versions[0];
      server.change([new Item({ ...fields, versions: [second] })]);
      yield* TestClock.adjust("2 seconds");
      assert.isNull(registry.get(app.deleting));
    })
  );

  it.effect("spares a version that arrived after the question", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([older]);
      server.change([withVersions(older, { number: 2 })]);
      registry.set(app.remove, { item: older, version: null });
      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(
        server.items.map(({ versions }) => versions.map((each) => each.number)),
        [[2]]
      );
      assert.strictEqual(registry.get(app.notice)?.text, "older.txt deleted");
    })
  );

  it.effect("goes on polling when a change gets no answer", () =>
    Effect.gen(function* test() {
      const { app, names, registry, server } = yield* start([older]);
      server.stalled = true;
      registry.set(app.setKept, { id: older.id, kept: true });
      server.change([newer, older]);
      yield* TestClock.adjust("12 seconds");

      assert.deepStrictEqual(names(), ["newer.txt", "older.txt"]);
      assert.strictEqual(registry.get(app.notice)?.tone, "problem");
    })
  );

  it.effect("never runs a change it has given up on", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([newer, older]);
      server.stalled = true;
      server.stalledList = true;
      registry.set(app.setKept, { id: older.id, kept: true });
      yield* TestClock.adjust("3 seconds");
      registry.set(app.remove, { item: newer, version: null });
      yield* TestClock.adjust("1 minute");

      assert.strictEqual(server.items.length, 2);
    })
  );

  it.effect("does not poll when it starts in the background", () =>
    Effect.gen(function* test() {
      const { server } = yield* start([], () => Effect.void, {
        active: false,
      });

      yield* TestClock.adjust("10 seconds");

      assert.strictEqual(server.lists, 0);
    })
  );
});

describe("keep and delete", () => {
  it.effect("keeps a file and shows it under Kept", () =>
    Effect.gen(function* test() {
      const { app, names, registry } = yield* start([
        fileItem("a", "a.txt"),
        fileItem("b", "b.txt"),
      ]);

      registry.set(app.setKept, { id: ItemId.make("b"), kept: true });
      yield* TestClock.adjust("1 millis");
      registry.set(app.openPlace, true);

      assert.deepStrictEqual(names(), ["b.txt"]);
      registry.set(app.selection, { id: ItemId.make("b"), version: null });
      assert.isNull(registry.get(app.selected)?.version.expiresAt);
    })
  );

  it.effect("deletes a file, says so, and clears the message", () =>
    Effect.gen(function* test() {
      const { app, names, registry } = yield* start([fileItem("a", "a.txt")]);
      registry.set(app.remove, { item: fileItem("a", "a.txt"), version: null });
      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(names(), []);
      assert.strictEqual(registry.get(app.notice)?.text, "a.txt deleted");

      yield* TestClock.adjust("2 seconds");
      assert.isNull(registry.get(app.notice));

      registry.set(app.remove, { item: fileItem("a", "a.txt"), version: null });
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(
        registry.get(app.notice)?.text,
        "That file is no longer in Carryall"
      );
    })
  );
});

describe("search", () => {
  it.effect("waits for a pause in typing and asks once", () =>
    Effect.gen(function* test() {
      const { app, names, registry, server } = yield* start([
        fileItem("a", "a.txt"),
        fileItem("b", "b.txt"),
      ]);

      const match = new Match({
        after: "",
        before: "the ",
        box: null,
        hit: "timeout",
        page: null,
        source: "text",
      });

      server.answers = () => [
        new SearchHit({
          itemId: ItemId.make("b"),
          matches: [match],
          version: 1,
        }),
      ];

      registry.set(app.query, "time");
      yield* TestClock.adjust("100 millis");
      registry.set(app.query, "timeout ");
      yield* TestClock.adjust("100 millis");

      assert.deepStrictEqual(server.searches, []);
      assert.isTrue(registry.get(app.contents).search.pending);

      yield* TestClock.adjust("200 millis");

      assert.deepStrictEqual(server.searches, ["timeout"]);
      assert.isFalse(registry.get(app.contents).search.pending);
      assert.deepStrictEqual(names(), ["b.txt"]);

      registry.set(app.selection, { id: ItemId.make("b"), version: null });
      assert.deepStrictEqual(registry.get(app.selected)?.match, match);

      registry.set(app.filters, { ...noFilters, from: "iPad" });
      assert.strictEqual(registry.get(app.contents).places.length, 0);
    })
  );
});

describe("search results", () => {
  const match = new Match({
    after: "",
    before: "the ",
    box: null,
    hit: "timeout",
    page: null,
    source: "text",
  });

  const hitOn = (id: string, version = 1) =>
    new SearchHit({ itemId: ItemId.make(id), matches: [match], version });

  it.effect("hides results of earlier words", () =>
    Effect.gen(function* test() {
      const { app, names, registry, server } = yield* start([
        fileItem("a", "a.txt"),
      ]);

      server.answers = () => [hitOn("a")];
      registry.set(app.query, "timeout");
      yield* TestClock.adjust("300 millis");
      assert.deepStrictEqual(names(), ["a.txt"]);

      registry.set(app.query, "other");
      assert.deepStrictEqual(names(), []);
      assert.strictEqual(registry.get(app.contents).places.length, 0);
      assert.isTrue(registry.get(app.contents).search.pending);
      assert.isNull(registry.get(app.selected));
    })
  );

  it.effect("keeps earlier results on screen, marked as waiting", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([fileItem("a", "a.txt")]);
      registry.mount(app.onScreen);

      const screen = () => {
        const { groups, total, waiting, words } = registry.get(app.onScreen);

        return [words, waiting, total, groups.length];
      };

      server.answers = (words) => (words === "nothing" ? [] : [hitOn("a")]);
      assert.deepStrictEqual(screen(), ["", false, 1, 1]);
      registry.set(app.query, "time");
      assert.deepStrictEqual(screen(), ["", true, 1, 1]);

      yield* TestClock.adjust("300 millis");
      assert.deepStrictEqual(screen(), ["time", false, 1, 1]);

      registry.set(app.query, "nothing");
      assert.deepStrictEqual(screen(), ["time", true, 1, 1]);

      yield* TestClock.adjust("300 millis");
      registry.set(app.query, "nothing at all");
      assert.deepStrictEqual(screen(), ["nothing at all", false, 0, 0]);
    })
  );

  it.effect("leaves search results alone, waiting or not", () =>
    Effect.gen(function* test() {
      const started = yield* start([fileItem("a", "a.txt", 20)]);
      const { app, registry, server } = started;

      server.answers = () => [hitOn("a")];
      registry.set(app.query, "time");
      yield* TestClock.adjust("9 seconds");
      const changes = watch(started);
      yield* TestClock.adjust("900 millis");
      const found = registry.get(app.onScreen);
      assert.strictEqual(found.total, 1);

      registry.set(app.query, "timeout");
      const waiting = registry.get(app.onScreen);
      assert.isTrue(waiting.waiting);
      const { onScreen } = changes;
      yield* TestClock.adjust("150 millis");
      assert.strictEqual(changes.now, 1);
      assert.strictEqual(changes.onScreen, onScreen);
      assert.strictEqual(registry.get(app.onScreen), waiting);

      yield* TestClock.adjust("1 second");
      const answered = registry.get(app.onScreen);
      assert.isFalse(answered.waiting);
      assert.strictEqual(answered.words, "timeout");
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(changes.now, 2);
      assert.strictEqual(registry.get(app.onScreen), answered);
    })
  );

  it.effect("lets go of the picked file when the search changes", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([
        fileItem("a", "a.txt"),
        fileItem("b", "b.txt", 1),
      ]);

      server.answers = () => [hitOn("b")];
      registry.set(app.query, "timeout");
      yield* TestClock.adjust("300 millis");
      assert.isNull(registry.get(app.selected));

      registry.set(app.selection, { id: ItemId.make("b"), version: null });
      assert.deepStrictEqual(registry.get(app.selected)?.match, match);

      registry.set(app.query, "");
      assert.isNull(registry.get(app.selected));
    })
  );

  it.effect("describes the version that matched, not the newest", () =>
    Effect.gen(function* test() {
      const koma = withVersions(fileItem("koma", "old-name.txt", 3), {
        addedBy: "you",
        createdAt: now,
        fileName: "new-name.txt",
        from: "iPad",
        number: 2,
      });

      const { app, registry, server } = yield* start([koma]);
      server.answers = () => [hitOn("koma")];
      registry.set(app.query, "timeout");
      yield* TestClock.adjust("300 millis");

      const { groups, tabs } = registry.get(app.contents);
      assert.strictEqual(groups[0]?.name, "Monday 21 December");
      assert.strictEqual(groups[0]?.entries[0]?.version.number, 1);
      assert.deepStrictEqual(
        tabs.map(({ label }) => label),
        ["All", "sietch"]
      );
      registry.set(app.selection, { id: koma.id, version: null });
      assert.strictEqual(registry.get(app.selected)?.version.number, 1);

      registry.set(app.filters, { ...noFilters, addedBy: "you" });
      assert.strictEqual(registry.get(app.contents).total, 0);
    })
  );

  it.effect("lets go of the picked result when a filter excludes it", () =>
    Effect.gen(function* test() {
      const koma = withVersions(fileItem("koma", "koma.txt"), {
        from: "iPad",
        number: 2,
      });

      const photo = withVersions(fileItem("photo", "photo.txt", 1), {
        from: "Pixel 9",
        number: 2,
      });

      const { app, registry, server } = yield* start([koma, photo]);
      server.answers = () => [hitOn("koma"), hitOn("photo", 2)];
      registry.set(app.query, "timeout");
      yield* TestClock.adjust("300 millis");
      registry.set(app.openItem, { id: koma.id, previewing: false });

      registry.set(app.filters, { ...noFilters, from: "Pixel 9" });

      assert.isNull(registry.get(app.selected));
      assert.isNull(registry.get(app.openItem));

      registry.set(app.openItem, { id: photo.id, previewing: false });
      registry.set(app.filters, noFilters);
      assert.strictEqual(registry.get(app.selected)?.item.id, photo.id);
    })
  );
});

describe("adding", () => {
  it.effect("does not bring back a file deleted before the answer", () =>
    Effect.gen(function* test() {
      const { app, names, registry, sends, server } = yield* start([]);

      server.lateness = Effect.sync(() => {
        server.change([]);
      }).pipe(Effect.andThen(Effect.sleep("3 seconds")));

      registry.set(app.addFiles, [file("a.txt", sends)]);
      registry.set(app.addPasted, "https://ratstack.sh/systems");
      yield* TestClock.adjust("10 seconds");

      assert.deepStrictEqual(registry.get(app.transfers), []);
      assert.deepStrictEqual(names(), []);
    })
  );

  it.effect("offers the picked file, or every file with that name", () =>
    Effect.gen(function* test() {
      const { app, registry, sends } = yield* start([
        fileItem("newer", "same.txt"),
        fileItem("older", "same.txt", 2),
      ]);

      const offered = () => {
        registry.set(app.clashes, []);
        registry.set(app.addFiles, [file("same.txt", sends)]);

        return registry
          .get(app.clashes)
          .flatMap(({ items }) => items.map(({ id }) => String(id)));
      };

      assert.deepStrictEqual(offered(), ["newer", "older"]);
      registry.set(app.selection, { id: ItemId.make("older"), version: null });
      assert.deepStrictEqual(offered(), ["older"]);
    })
  );

  it.effect("is unfinished until every file is sent or dismissed", () =>
    Effect.gen(function* test() {
      const { app, registry, sends } = yield* start([fileItem("a", "a.txt")]);
      const unfinished = () => registry.get(app.unfinished);

      registry.set(app.addFiles, [file("a.txt", sends)]);
      assert.isTrue(unfinished());
      registry.set(app.clashes, []);
      assert.isFalse(unfinished());

      registry.set(app.addFiles, [file("b.txt", sends)]);
      assert.isTrue(unfinished());
      yield* TestClock.adjust("1 millis");
      assert.isFalse(unfinished());
    })
  );

  it.effect("lets go of a file once it is sent", () =>
    Effect.gen(function* test() {
      const { app, registry, sends } = yield* start([]);
      const sent = file("a.txt", sends);

      const holders = () =>
        [...registry.getNodes().values()].filter((node) =>
          Option.toArray(node.valueOption())
            .flat(Number.POSITIVE_INFINITY)
            .includes(sent)
        ).length;

      registry.set(app.addFiles, [sent]);
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(holders(), 0);
    })
  );

  it.effect("uploads a new file and says so", () =>
    Effect.gen(function* test() {
      const { app, names, registry, sends } = yield* start([]);
      registry.set(app.addFiles, [file("a.txt", sends), file("b.txt", sends)]);
      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(names().toSorted(), ["a.txt", "b.txt"]);
      assert.deepStrictEqual(registry.get(app.transfers), []);
      assert.match(registry.get(app.notice)?.text ?? "", /added$/u);
    })
  );

  it.effect("asks before adding a file whose name is taken", () =>
    Effect.gen(function* test() {
      const { app, registry, sends, server } = yield* start([
        fileItem("a", "a.txt"),
      ]);

      const add = Effect.fnUntraced(function* add(asVersion: boolean) {
        registry.set(app.addFiles, [file("a.txt", sends)]);
        yield* TestClock.adjust("1 millis");
        const clashes = registry.get(app.clashes);

        assert.deepStrictEqual(
          clashes.map(({ versionOf }) => versionOf),
          [null]
        );

        registry.set(
          app.settleClashes,
          clashes.map((clash) => ({
            ...clash,
            versionOf: asVersion ? (clash.items[0]?.id ?? null) : null,
          }))
        );
        yield* TestClock.adjust("1 millis");

        return server.items.map(({ versions }) => versions.length);
      });

      assert.deepStrictEqual(yield* add(true), [2]);
      assert.deepStrictEqual(yield* add(false), [1, 2]);
    })
  );

  it.effect("keeps a failed upload so it can continue", () =>
    Effect.gen(function* test() {
      const { app, names, registry, sends } = yield* start([]);
      let blocked = true;

      const flaky: SendRange = (request) =>
        blocked
          ? Effect.fail(new TransferFailed({ cause: "full", status: 507 }))
          : sends(request);

      registry.set(app.addFiles, [file("a.txt", flaky)]);
      yield* TestClock.adjust("1 millis");
      const [failed] = registry.get(app.transfers);

      assert.match(failed?.problem ?? "", /almost full/u);
      assert.isNotNull(failed?.uploadId);

      blocked = false;

      if (failed) {
        registry.set(app.retryTransfer, failed.key);
      }

      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(names(), ["a.txt"]);
      assert.deepStrictEqual(registry.get(app.transfers), []);
    })
  );

  it.effect("knows which uploads are sending after a retry", () =>
    Effect.gen(function* test() {
      const { app, registry } = yield* start([]);
      const full = new TransferFailed({ cause: "full", status: 507 });

      const sending = () =>
        registry
          .get(app.transfers)
          .map(({ file: { fileName }, sending: active }) => [fileName, active]);

      registry.set(app.addFiles, [file("a", () => Effect.fail(full))]);
      yield* TestClock.adjust("1 millis");

      registry.set(
        app.addFiles,
        ["b", "c", "d"].map((name) => file(name, () => Effect.never))
      );
      yield* TestClock.adjust("1 millis");

      const [failed] = registry.get(app.transfers);

      if (failed) {
        registry.set(app.retryTransfer, failed.key);
      }

      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(sending(), [
        ["a", false],
        ["b", true],
        ["c", true],
        ["d", true],
      ]);
    })
  );

  it.effect("cancels an upload and removes it from the server", () =>
    Effect.gen(function* test() {
      const { app, names, registry, server } = yield* start([]);
      registry.set(app.addFiles, [file("a.txt", () => Effect.never)]);
      yield* TestClock.adjust("1 millis");
      const [transfer] = registry.get(app.transfers);

      assert.strictEqual(server.uploads.size, 1);

      if (transfer) {
        registry.set(app.cancelTransfer, transfer.key);
      }

      yield* TestClock.adjust("1 millis");

      assert.strictEqual(server.uploads.size, 0);
      assert.deepStrictEqual(registry.get(app.transfers), []);
      assert.deepStrictEqual(names(), []);
    })
  );

  it.effect("sends at most three files at once", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([]);

      registry.set(
        app.addFiles,
        ["a", "b", "c", "d", "e"].map((name) => file(name, () => Effect.never))
      );
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(registry.get(app.transfers).length, 5);
      assert.strictEqual(server.uploads.size, 3);
    })
  );

  it.effect("adds pasted links and text", () =>
    Effect.gen(function* test() {
      const { app, registry, server } = yield* start([]);
      registry.set(app.addPasted, "https://ratstack.sh/systems");
      yield* TestClock.adjust("1 millis");
      registry.set(app.addPasted, "Three things to fix");
      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(
        server.items.map(({ kind, name, url }) => [kind, name, url]),
        [
          ["text", "Three things to fix.txt", null],
          ["link", "ratstack.sh/systems", "https://ratstack.sh/systems"],
        ]
      );
    })
  );
});

describe("copying and previews", () => {
  it.effect("says when only part of a text was copied", () =>
    Effect.gen(function* test() {
      const { app, registry } = yield* start([]);

      registry.set(app.copyText, { partial: false, text: "all of it" });
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(registry.get(app.notice)?.text, "Text copied");

      registry.set(app.copyText, { partial: true, text: "the start" });
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(
        registry.get(app.notice)?.text,
        "Copied the part shown"
      );
    })
  );

  it.effect("reports whether the link was copied", () =>
    Effect.gen(function* test() {
      const works = yield* start([]);
      works.registry.set(works.app.copyLink, "http://carryall/f/1");

      const blocked = yield* start([], () =>
        Effect.fail(new CopyFailed({ cause: "denied" }))
      );

      blocked.registry.set(blocked.app.copyLink, "http://carryall/f/1");
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(
        works.registry.get(works.app.notice)?.text,
        "Link copied"
      );
      assert.strictEqual(
        blocked.registry.get(blocked.app.notice)?.tone,
        "problem"
      );
    })
  );

  it.effect("reads only the start of a text file", () =>
    Effect.gen(function* test() {
      const { app, registry } = yield* start([]);
      const { versions } = fileItem("a", "a.txt");
      const preview = app.textPreview(versions[0]);
      registry.mount(preview);
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(
        AsyncResult.getOrThrow(registry.get(preview)),
        "http://carryall/f/aaaaaaaaaaaaaaaa/a.txt bytes=0-199999"
      );

      const lines = app.firstLines(versions[0]);
      registry.mount(lines);
      yield* TestClock.adjust("1 millis");

      assert.strictEqual(
        AsyncResult.getOrThrow(registry.get(lines)),
        "http://carryall/f/aaaaaaaaaaaaaaaa/a.txt bytes=0-2047"
      );
    })
  );
});
