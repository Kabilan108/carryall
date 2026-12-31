import {
  Item,
  ItemId,
  Match,
  SearchHit,
  Sha256,
  Version,
} from "@carryall/contracts/domain";
import { assert, describe, it } from "@effect/vitest";
import { Clock, DateTime, Effect, Layer } from "effect";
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
        from: "sietch",
        mediaType: "text/plain",
        number: 1,
        pageCount: null,
        sha256: Sha256.make("a".repeat(64)),
        size: 10,
        thumbnail: "none",
      }),
    ],
  });
};

const file = (fileName: string, send: SendRange): LocalFile => ({
  fileName,
  mediaType: "text/plain",
  send,
  size: 10,
});

const start = Effect.fnUntraced(function* start(
  items: readonly Item[],
  copy: (text: string) => Effect.Effect<void, CopyFailed> = () => Effect.void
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
      .groups.flatMap((group) => group.items.map(({ name }) => name));

  return { app, names, registry, sends, server };
});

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

describe("selection", () => {
  it.effect("falls back to the first file and notices a missing one", () =>
    Effect.gen(function* test() {
      const { app, registry } = yield* start([
        fileItem("old", "old.txt", 2),
        fileItem("new", "new.txt"),
      ]);

      assert.strictEqual(registry.get(app.selected)?.item.name, "new.txt");

      registry.set(app.selection, { id: ItemId.make("old"), version: null });
      assert.strictEqual(registry.get(app.selected)?.item.name, "old.txt");

      registry.set(app.selection, { id: ItemId.make("gone"), version: null });
      assert.isNull(registry.get(app.selected));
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
      assert.isNull(registry.get(app.selected)?.version.expiresAt);
    })
  );

  it.effect("deletes a file, says so, and clears the message", () =>
    Effect.gen(function* test() {
      const { app, names, registry } = yield* start([fileItem("a", "a.txt")]);
      registry.set(app.remove, fileItem("a", "a.txt"));
      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(names(), []);
      assert.strictEqual(registry.get(app.notice)?.text, "a.txt deleted");

      yield* TestClock.adjust("2 seconds");
      assert.isNull(registry.get(app.notice));

      registry.set(app.remove, fileItem("a", "a.txt"));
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
      assert.deepStrictEqual(registry.get(app.selected)?.match, match);

      registry.set(app.filters, { ...noFilters, from: "iPad" });
      assert.strictEqual(registry.get(app.contents).places.length, 0);
    })
  );
});

describe("adding", () => {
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
          clashes.map((clash) => clash.asVersion),
          [false]
        );

        registry.set(
          app.settleClashes,
          clashes.map((clash) => ({ ...clash, asVersion }))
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
        registry.set(app.retryTransfer, failed);
      }

      yield* TestClock.adjust("1 millis");

      assert.deepStrictEqual(names(), ["a.txt"]);
      assert.deepStrictEqual(registry.get(app.transfers), []);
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
        registry.set(app.cancelTransfer, transfer);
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
    })
  );
});
