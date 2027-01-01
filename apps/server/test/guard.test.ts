import { networkInterfaces } from "node:os";

import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  TestPlatform,
  phoneAddress,
  put,
  request,
  startServer,
  temporaryFolder,
} from "./harness.ts";

const outsideAddress = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .find(({ family, internal }) => family === "IPv4" && !internal)?.address;

const deviceIn = (body: string) =>
  /"device":"(?<name>[^"]*)"/u.exec(body)?.groups?.name;

describe("callers", () => {
  it.effect("are named by the last forwarded address", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const nameFor = (forwarded: string) =>
        request(server, "GET", "/api/status", {
          headers: { "x-forwarded-for": forwarded },
        }).pipe(Effect.map(({ body }) => deviceIn(body)));

      assert.strictEqual(yield* nameFor(phoneAddress), "Pixel 9");
      assert.strictEqual(yield* nameFor(`${phoneAddress}, 100.64.0.8`), "ipad");

      const local = yield* request(server, "GET", "/api/status");
      assert.strictEqual(deviceIn(local.body), "sietch");

      const { deviceKinds } = yield* server.api.system.status();
      assert.deepStrictEqual(deviceKinds, { "Pixel 9": "phone" });

      const item = yield* put(server, { contents: "a" });
      assert.strictEqual(item.versions[0].from, "sietch");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("are refused everywhere when Tailscale doesn't know them", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      for (const forwarded of ["203.0.113.9", "127.0.0.1", "nonsense", ""]) {
        for (const path of ["/", "/api/status", "/f/x/y", "/nowhere"]) {
          const { body, status } = yield* request(server, "GET", path, {
            headers: { "x-forwarded-for": forwarded },
          });

          assert.strictEqual(status, 403, `${forwarded} ${path}`);
          assert.include(body, "Refused");
        }
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect.skipIf(outsideAddress === undefined)(
    "can't forge the header without going through the proxy",
    () =>
      Effect.gen(function* test() {
        const address = outsideAddress ?? "";

        const server = yield* startServer(yield* temporaryFolder, {
          CARRYALL_HOSTS: address,
          CARRYALL_LISTEN: address,
        });

        const { status } = yield* request(server, "GET", "/api/status", {
          headers: { "x-forwarded-for": phoneAddress },
        });

        assert.strictEqual(status, 403);
      }).pipe(Effect.provide(TestPlatform))
  );
});

describe("other websites", () => {
  it.effect("can't change anything", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const item = yield* put(server, { contents: "a" });
      const path = `/api/items/${item.id}`;

      for (const headers of [
        {},
        { "sec-fetch-site": "cross-site", "x-carryall": "1" },
        { "sec-fetch-site": "same-site", "x-carryall": "1" },
      ]) {
        const { status } = yield* request(server, "DELETE", path, { headers });
        assert.strictEqual(status, 403);
      }

      const read = yield* request(server, "GET", path);
      assert.strictEqual(read.status, 200);
      assert.isUndefined(read.headers["access-control-allow-origin"]);

      const own = yield* request(server, "DELETE", path, {
        headers: { "sec-fetch-site": "same-origin", "x-carryall": "1" },
      });

      assert.strictEqual(own.status, 204);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("can't reach the server under their own name", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder, {
        CARRYALL_HOSTS: "127.0.0.1,Carryall.example.ts.net",
      });

      const statusFor = (host: string) =>
        request(server, "GET", "/api/status", { headers: { host } }).pipe(
          Effect.map(({ status }) => status)
        );

      assert.strictEqual(yield* statusFor("evil.example"), 403);
      assert.strictEqual(yield* statusFor("127.0.0.1.evil.example"), 403);
      assert.strictEqual(yield* statusFor("carryall.example.ts.net"), 200);
      assert.strictEqual(yield* statusFor("carryall.example.ts.net:443"), 200);
    }).pipe(Effect.provide(TestPlatform))
  );
});
