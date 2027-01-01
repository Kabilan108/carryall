import {
  Alias,
  Item,
  ItemId,
  Sha256,
  Version,
} from "@carryall/contracts/domain";
import { assert, it } from "@effect/vitest";
import { Clock, DateTime, Effect, Layer, Schema } from "effect";
import {
  HttpClient,
  HttpClientResponse,
  HttpServerResponse,
} from "effect/http";
import { AtomRegistry } from "effect/reactivity";
import { TestClock } from "effect/testing";

import { TransferFailed } from "../uploader.ts";
import { createApp } from "./app.ts";
import { MemoryServer } from "./memory-server.ts";
import { Installed } from "./updates.ts";

const installed = { packageName: "dev.kabilan.carryall", versionCode: 4 };

it("requires a positive installed Android version code", () => {
  assert.isTrue(Schema.is(Installed)(installed));

  for (const versionCode of [-1, 0, 1.5]) {
    assert.isFalse(Schema.is(Installed)({ ...installed, versionCode }));
  }
});

const release = (versionCode: number, kept = true): Item =>
  new Item({
    alias: Alias.make("carryall-app"),
    createdAt: 0,
    id: ItemId.make("app"),
    kept,
    kind: "file",
    name: "Carryall",
    updatedAt: 0,
    url: null,
    versions: [
      new Version({
        addedBy: "you",
        createdAt: 0,
        expiresAt: null,
        fileName: `carryall-${versionCode}.apk`,
        folder: false,
        from: "sietch",
        mediaType: "application/vnd.android.package-archive",
        number: versionCode,
        pageCount: null,
        seconds: null,
        sha256: Sha256.make(versionCode.toString(16).padStart(64, "0")),
        size: 10,
        thumbnail: "none",
      }),
    ],
  });

const start = Effect.gen(function* start() {
  const server = new MemoryServer("jacurutu");
  const clock = yield* Clock.Clock;
  const requests: string[] = [];
  const answer = { status: 200 };
  server.change([release(5)]);

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      requests.push(`${request.method} ${request.url}`);

      return HttpClientResponse.fromWeb(
        request,
        HttpServerResponse.toWeb(
          HttpServerResponse.empty({
            headers: { etag: `"${server.items[0]?.versions[0].sha256}"` },
            status: answer.status,
          })
        )
      );
    })
  );

  const app = createApp({
    active: true,
    copy: () => Effect.void,
    layer: Layer.mergeAll(
      server.client,
      Layer.succeed(HttpClient.HttpClient, http)
    ).pipe(Layer.provideMerge(Layer.succeed(Clock.Clock, clock))),
    origin: "http://carryall",
    place: { locale: "en-GB", zone: DateTime.zoneMakeNamedUnsafe("UTC") },
    textFile: (fileName) => ({
      fileName,
      mediaType: "text/plain",
      send: () => Effect.fail(new TransferFailed({ cause: "unused" })),
      size: 0,
    }),
  });

  const registry = yield* AtomRegistry.AtomRegistry;
  const show = () => registry.mount(app.updateFor({ ...installed }));

  const offered = () =>
    registry.get(app.updateFor({ ...installed }))?.versionCode ?? null;

  registry.mount(app.polling);

  return { answer, app, offered, registry, requests, server, show };
});

it.effect("asks once per release, whatever polls, renders or other edits", () =>
  Effect.gen(function* test() {
    const { offered, requests, server, show } = yield* start;
    const hide = show();
    yield* TestClock.adjust("1 minute");
    assert.strictEqual(offered(), 5);

    hide();
    yield* TestClock.adjust("10 seconds");
    show();
    server.change([release(5, false)]);
    yield* TestClock.adjust("1 minute");

    assert.strictEqual(offered(), 5);
    assert.deepStrictEqual(requests, [
      "HEAD http://carryall/carryall-app/latest",
    ]);

    server.change([release(6)]);
    yield* TestClock.adjust("2 seconds");
    assert.strictEqual(offered(), 6);
    assert.lengthOf(requests, 2);
  }).pipe(Effect.provide(AtomRegistry.layer))
);

it.effect("waits a minute after a failed check before asking again", () =>
  Effect.gen(function* test() {
    const { answer, offered, requests, show } = yield* start;
    answer.status = 503;
    show();
    yield* TestClock.adjust("50 seconds");
    assert.isNull(offered());
    assert.lengthOf(requests, 1);

    answer.status = 200;
    yield* TestClock.adjust("10 seconds");
    assert.strictEqual(offered(), 5);
    assert.lengthOf(requests, 2);
  }).pipe(Effect.provide(AtomRegistry.layer))
);

it.effect("doesn’t repeat a check the server answered with an error", () =>
  Effect.gen(function* test() {
    const { answer, offered, requests, show } = yield* start;
    answer.status = 404;
    show();
    yield* TestClock.adjust("5 minutes");
    assert.isNull(offered());
    assert.lengthOf(requests, 1);
  }).pipe(Effect.provide(AtomRegistry.layer))
);

it.effect(
  "offers nothing offline or in the background, then checks again",
  () =>
    Effect.gen(function* test() {
      const { app, offered, registry, requests, server, show } = yield* start;
      show();
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(offered(), 5);

      server.refusing = "Offline";
      yield* TestClock.adjust("2 seconds");
      assert.isNull(offered());

      server.refusing = null;
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(offered(), 5);

      registry.set(app.active, false);
      assert.isNull(offered());
      yield* TestClock.adjust("1 hour");
      assert.lengthOf(requests, 2);

      registry.set(app.active, true);
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(offered(), 5);
      assert.lengthOf(requests, 3);
    }).pipe(Effect.provide(AtomRegistry.layer))
);

it.effect("hides a dismissed release until a newer one arrives", () =>
  Effect.gen(function* test() {
    const { app, offered, registry, server, show } = yield* start;
    show();
    yield* TestClock.adjust("1 millis");
    registry.set(app.dismissedUpdate, 5);
    assert.isNull(offered());

    server.change([release(6)]);
    yield* TestClock.adjust("2 seconds");
    assert.strictEqual(offered(), 6);
  }).pipe(Effect.provide(AtomRegistry.layer))
);
