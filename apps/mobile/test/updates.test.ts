import { newerRelease } from "@carryall/client/state/updates";
import { noFilters } from "@carryall/client/view/listing";
import { filePath } from "@carryall/contracts/routes";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { AtomRegistry } from "effect/reactivity";

import {
  alias,
  eventually,
  put,
  request,
  sha256,
  startServer,
  temporaryFolder,
  TestPlatform,
} from "../../server/test/harness.ts";
import type { TestServer } from "../../server/test/harness.ts";
import { updateRequest } from "../src/download-request.ts";
import { mobileApp } from "../src/platform.ts";

const installed = { packageName: "dev.kabilan.carryall", versionCode: 4 };

const publish = (server: TestServer, fileName: string, contents = fileName) =>
  put(server, {
    target: alias("carryall-app"),
    contents,
    fileName,
    kept: true,
    mediaType: "application/vnd.android.package-archive",
  });

const watch = Effect.fnUntraced(function* watch(
  server: TestServer,
  etagFor: (etag: string) => string | null = (etag) => etag
) {
  const requests: string[] = [];

  const run = Effect.runPromiseWith(
    yield* Effect.context<HttpClient.HttpClient>()
  );

  const forward = Effect.fnUntraced(function* forward(incoming: Request) {
    const { pathname, search } = new URL(incoming.url);
    const head = incoming.method === "HEAD";
    requests.push(`${incoming.method} ${pathname}`);

    const response = yield* HttpClientRequest.make(head ? "HEAD" : "GET")(
      `${server.url}${pathname}${search}`
    ).pipe(HttpClient.execute);

    const headers = new Headers(response.headers);
    const etag = head ? etagFor(headers.get("etag") ?? "") : null;
    headers.delete("etag");

    if (etag !== null) {
      headers.set("etag", etag);
    }

    return new Response(head ? null : yield* response.text, {
      headers,
      status: response.status,
    });
  });

  const proxy = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (incoming) => run(forward(incoming)),
      })
    ),
    (running) => Effect.promise(() => running.stop(true))
  );

  const app = mobileApp(`http://127.0.0.1:${proxy.port}`);
  const registry = yield* AtomRegistry.AtomRegistry;
  const offers: (number | null)[] = [];
  const offer = app.updateFor(installed);

  registry.subscribe(
    offer,
    (release) => {
      offers.push(release?.versionCode ?? null);
    },
    { immediate: true }
  );
  registry.mount(app.polling);
  registry.set(app.active, true);

  const until = (versionCode: number) =>
    eventually(
      Effect.sync(() => registry.get(offer)),
      (release) => release?.versionCode === versionCode
    );

  return { app, offers, registry, requests, until };
});

it.effect("offers the release the server confirms, without fetching it", () =>
  Effect.gen(function* test() {
    const server = yield* startServer(yield* temporaryFolder);
    yield* publish(server, "carryall-4.apk");
    yield* publish(server, "carryall-5.apk");
    const { app, registry, requests, until } = yield* watch(server);
    registry.set(app.filters, { ...noFilters, addedBy: "agent", from: "none" });
    const release = yield* until(5);
    assert.isNotNull(release);

    assert.deepStrictEqual(
      requests.filter((each) => !each.startsWith("GET /api/")),
      ["HEAD /carryall-app/latest"]
    );

    const wanted = updateRequest(server.url, 7, release);

    assert.deepStrictEqual(wanted, {
      id: 7,
      mode: "update",
      origin: server.url,
      path: filePath(sha256("carryall-5.apk"), "carryall-5.apk"),
      fileName: "carryall-5.apk",
      mediaType: "application/vnd.android.package-archive",
      sha256: sha256("carryall-5.apk"),
      size: 14,
      versionCode: 5,
    });

    yield* publish(server, "carryall-6.apk");
    registry.set(app.retry, undefined);
    yield* until(6);
    assert.strictEqual(
      (yield* request(server, "GET", wanted.path)).body,
      "carryall-5.apk"
    );
  }).pipe(Effect.provide([TestPlatform, AtomRegistry.layer]))
);

it.effect.each<[string, (etag: string) => string | null]>([
  ["a weak tag", (etag) => `W/${etag}`],
  ["an unquoted hash", (etag) => etag.slice(1, -1)],
  ["a shortened hash", (etag) => `${etag.slice(0, 17)}"`],
  ["other contents", () => `"${sha256("other")}"`],
  ["no tag", () => null],
])("never offers a release when the server answers with %s", ([, change]) =>
  Effect.gen(function* test() {
    const server = yield* startServer(yield* temporaryFolder);
    yield* publish(server, "carryall-5.apk");
    const wrong = `"${sha256("carryall-5.apk")}"`;

    const { app, offers, registry, requests, until } = yield* watch(
      server,
      (etag) => (etag === wrong ? change(etag) : etag)
    );

    yield* eventually(
      Effect.sync(() => requests),
      (sent) => sent.includes("HEAD /carryall-app/latest")
    );
    yield* publish(server, "carryall-6.apk");
    registry.set(app.retry, undefined);
    yield* until(6);
    assert.deepStrictEqual(offers, [null, 6]);
  }).pipe(Effect.provide([TestPlatform, AtomRegistry.layer]))
);

it.effect("reads the version code only from a canonical newest file name", () =>
  Effect.gen(function* test() {
    const server = yield* startServer(yield* temporaryFolder);

    for (const [fileName, versionCode] of [
      ["carryall-5.apk", 5],
      ["carryall-4.apk", null],
      ["carryall-3.apk", null],
      ["carryall-0.apk", null],
      ["carryall-05.apk", null],
      ["carryall--5.apk", null],
      ["carryall-5.0.apk", null],
      ["carryall-5.APK", null],
      ["Carryall-5.apk", null],
      ["carryall-5 (1).apk", null],
      ["carryall-5.apk.zip", null],
      ["carryall-2100000001.apk", null],
      ["carryall-99999999999.apk", null],
      ["carryall-2100000000.apk", 2_100_000_000],
    ] as const) {
      const item = yield* publish(server, fileName);
      assert.strictEqual(
        newerRelease([item], installed)?.versionCode ?? null,
        versionCode,
        fileName
      );
    }
  }).pipe(Effect.provide(TestPlatform))
);

it.effect("offers releases to the preview and production apps only", () =>
  Effect.gen(function* test() {
    const server = yield* startServer(yield* temporaryFolder);
    const fileName = "carryall-5.apk";
    const item = yield* publish(server, fileName);

    const offeredTo = (packageName: string) =>
      newerRelease([item], { packageName, versionCode: 4 }) !== null;

    assert.isTrue(offeredTo("dev.kabilan.carryall"));
    assert.isTrue(offeredTo("dev.kabilan.carryall.preview"));
    assert.isFalse(offeredTo("dev.kabilan.carryall.dev"));

    const other = yield* put(server, {
      target: alias("other-app"),
      contents: "other",
      fileName,
    });

    const folder = yield* put(server, {
      target: alias("carryall-app"),
      contents: "folder",
      fileName,
      folder: true,
    });

    assert.isNull(newerRelease([other], installed));
    assert.isNull(newerRelease([folder], installed));
  }).pipe(Effect.provide(TestPlatform))
);
