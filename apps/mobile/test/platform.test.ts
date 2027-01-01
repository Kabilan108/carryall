import { Carryall } from "@carryall/client/api";
import { UploadId } from "@carryall/contracts/domain";
import { filePath } from "@carryall/contracts/routes";
import { assert, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { AtomRegistry } from "effect/reactivity";
import { TestClock } from "effect/testing";

import {
  TestPlatform,
  eventually,
  put,
  sha256,
  startServer,
  temporaryFolder,
} from "../../server/test/harness.ts";
import { clientLayer, mobileApp } from "../src/platform.ts";

it.effect(
  "times out silent control requests and gives finish longer to hash",
  () =>
    Effect.gen(function* test() {
      const requests = new Set<number>();

      const listener = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              data(socket, chunk) {
                requests.add(socket.remotePort);

                if (chunk.toString().startsWith("POST")) {
                  socket.write(
                    "HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n{"
                  );
                }
              },
            },
          })
        ),
        (server) =>
          Effect.sync(() => {
            server.stop(true);
          })
      );

      const { uploads } = yield* Carryall.pipe(
        Effect.provide(clientLayer(`http://127.0.0.1:${listener.port}`))
      );

      const params = { id: UploadId.make("paused") };
      const get = yield* Effect.forkChild(Effect.flip(uploads.get({ params })));

      const finish = yield* Effect.forkChild(
        Effect.flip(uploads.finish({ params, payload: { sha256: null } }))
      );

      yield* eventually(
        Effect.sync(() => requests.size),
        (size) => size === 2
      );
      yield* TestClock.adjust("30 seconds");
      const error = yield* Fiber.join(get);
      assert.isTrue(HttpClientError.isHttpClientError(error));
      assert.isTrue(HttpClient.isTransientError(error));
      assert.isUndefined(finish.pollUnsafe());
      yield* TestClock.adjust("270 seconds");
      assert.isTrue(HttpClient.isTransientError(yield* Fiber.join(finish)));
    })
);

it.effect(
  "loads the gallery on activation and clears selection when opening Kept",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const recent = yield* put(server, { contents: "one" });
      const kept = yield* put(server, { contents: "two", kept: true });
      const app = mobileApp(server.url);
      const registry = yield* AtomRegistry.AtomRegistry;

      registry.mount(app.polling);
      assert.isFalse(registry.get(app.active));
      assert.isNull(registry.get(app.selected));
      registry.set(app.active, true);

      const listing = yield* eventually(
        Effect.sync(() => registry.get(app.listing)),
        ({ revision, problem }) => revision !== null || problem !== null
      );

      assert.isNull(listing.problem);
      assert.isTrue(
        registry
          .get(app.contents)
          .groups.some(({ entries }) =>
            entries.some(({ item }) => item.id === recent.id)
          )
      );
      registry.set(app.selection, { id: recent.id, version: null });
      assert.strictEqual(registry.get(app.selected)?.item.id, recent.id);
      registry.set(app.openPlace, true);
      assert.isNull(registry.get(app.selected));

      const { groups, total } = registry.get(app.contents);

      assert.strictEqual(total, 1);
      assert.strictEqual(groups[0]?.entries[0]?.item.id, kept.id);
    }).pipe(Effect.provide([TestPlatform, AtomRegistry.layer]))
);

it.effect(
  "sends pasted UTF-8 through the app and reads it through the worker layer",
  () =>
    Effect.gen(function* test() {
      const { url } = yield* startServer(yield* temporaryFolder);
      const app = mobileApp(url);

      const registry = yield* AtomRegistry.AtomRegistry;

      const text = "A note\n你好 🌍\n";
      registry.set(app.addPasted, text);
      yield* eventually(
        Effect.sync(() => registry.get(app.transfers)),
        (pending) => pending.length === 0 || pending[0]?.problem !== null
      );
      assert.isEmpty(registry.get(app.transfers));

      const { groups } = registry.get(app.contents);
      const entry = groups[0]?.entries[0];
      assert.isDefined(entry);
      assert.strictEqual(entry.item.kind, "text");
      assert.strictEqual(entry.version.sha256, sha256(text));

      yield* Effect.gen(function* verify() {
        const { items } = yield* Carryall;
        const item = yield* items.get({ params: { id: entry.item.id } });
        const [version] = item.versions;

        const response = yield* HttpClient.get(
          url + filePath(version.sha256, version.fileName)
        );

        assert.strictEqual(yield* response.text, text);
      }).pipe(Effect.provide(clientLayer(url)));
    }).pipe(Effect.provide([TestPlatform, AtomRegistry.layer]))
);
