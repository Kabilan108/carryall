import { Alias } from "@carryall/contracts/domain";
import {
  filePath,
  itemPath,
  latestPath,
  pagePath,
  thumbnailPath,
} from "@carryall/contracts/routes";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  TestPlatform,
  alias,
  put,
  request,
  startServer,
  temporaryFolder,
} from "./harness.ts";

const contents = "0123456789";

describe("downloads", () => {
  it.effect("serve single ranges and honor If-Range", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const item = yield* put(server, { contents });
      const path = filePath(item.versions[0].sha256, "note.txt");
      const etag = `"${item.versions[0].sha256}"`;

      const get = (headers: Readonly<Record<string, string>>) =>
        request(server, "GET", path, { headers });

      for (const [range, body, described] of [
        ["bytes=2-4", "234", "bytes 2-4/10"],
        ["bytes=7-", "789", "bytes 7-9/10"],
        ["bytes=-2", "89", "bytes 8-9/10"],
        ["bytes=8-99", "89", "bytes 8-9/10"],
      ] as const) {
        const part = yield* get({ range });
        assert.strictEqual(part.status, 206);
        assert.strictEqual(part.body, body);
        assert.strictEqual(part.headers["content-range"], described);
      }

      const same = yield* get({ "if-range": etag, range: "bytes=0-0" });
      assert.strictEqual(same.status, 206);

      for (const headers of [
        { "if-range": '"other"', range: "bytes=0-0" },
        { range: "bytes=0-1,4-5" },
        { range: "bytes=5-2" },
        { range: "lines=1-2" },
      ]) {
        const whole = yield* get(headers);
        assert.strictEqual(whole.status, 200);
        assert.strictEqual(whole.body, contents);
        assert.strictEqual(whole.headers["content-length"], "10");
        assert.isUndefined(whole.headers["content-range"]);
      }

      const beyond = yield* get({ range: "bytes=10-" });
      assert.strictEqual(beyond.status, 416);
      assert.strictEqual(beyond.headers["content-range"], "bytes */10");

      const known = yield* get({ "if-none-match": etag });
      assert.strictEqual(known.status, 304);
      assert.strictEqual(known.body, "");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("answer HEAD with the full length", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const item = yield* put(server, { contents });

      const head = yield* request(
        server,
        "HEAD",
        filePath(item.versions[0].sha256, "note.txt"),
        { headers: { range: "bytes=0-1" } }
      );

      assert.strictEqual(head.status, 200);
      assert.strictEqual(head.headers["content-length"], "10");
      assert.strictEqual(head.headers["accept-ranges"], "bytes");
      assert.include(head.headers["cache-control"], "immutable");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("never let an uploaded page or drawing act as Carryall", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      for (const [mediaType, opens] of [
        ["text/html", "attachment"],
        ["image/svg+xml", "attachment"],
        ["application/xhtml+xml", "attachment"],
        ["image/strange+xml", "attachment"],
        ["video/strange+xml", "attachment"],
        ["TEXT/HTML; charset=utf-8", "attachment"],
        ["text/html\r\nx-bad: 1", "attachment"],
        ["image/png", "inline"],
        ["application/pdf", "inline"],
        ["text/plain", "inline"],
      ] as const) {
        const item = yield* put(server, {
          contents: `<script>${mediaType}</script>`,
          mediaType,
        });

        const { headers } = yield* request(
          server,
          "GET",
          filePath(item.versions[0].sha256, "a.html")
        );

        assert.match(
          headers["content-disposition"] ?? "",
          new RegExp(`^${opens};`, "u")
        );

        assert.strictEqual(headers["x-content-type-options"], "nosniff");

        assert.strictEqual(
          headers["cross-origin-resource-policy"],
          "same-origin"
        );

        assert.match(
          headers["content-security-policy"] ?? "",
          /^sandbox; default-src 'none'; frame-ancestors 'none';/u
        );

        assert.isUndefined(headers["x-bad"]);
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("let audio and video play, still without scripts", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      for (const mediaType of ["audio/mpeg", "video/mp4"]) {
        const item = yield* put(server, { contents: mediaType, mediaType });

        const { headers } = yield* request(
          server,
          "GET",
          filePath(item.versions[0].sha256, "a")
        );

        assert.match(
          headers["content-security-policy"] ?? "",
          /^sandbox allow-same-origin; default-src 'none'; frame-ancestors 'none';/u
        );

        assert.notInclude(headers["content-security-policy"], "script");
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("can't be loaded as scripts, styles or workers", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const item = yield* put(server, {
        contents: "alert(1)",
        mediaType: "text/javascript",
        target: alias("koma"),
      });

      const paths = [
        filePath(item.versions[0].sha256, "a.js"),
        latestPath(Alias.make("koma")),
        `${itemPath(item.id)}/latest`,
        thumbnailPath(item.id, 1),
        pagePath(item.id, 1, 1),
      ];

      for (const path of paths) {
        const load = (destination: string) =>
          request(server, "GET", path, {
            headers: { "sec-fetch-dest": destination },
          });

        for (const destination of [
          "script",
          "serviceworker",
          "sharedworker",
          "style",
          "worker",
        ]) {
          const refused = yield* load(destination);
          assert.strictEqual(refused.status, 403, `${path} ${destination}`);
          assert.notInclude(refused.body, "alert");
        }

        const opened = yield* load("document");
        assert.notStrictEqual(opened.status, 403, path);

        if (opened.status === 200) {
          assert.strictEqual(opened.headers.vary, "sec-fetch-dest");
        }
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("keep strange names inside the header", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const fileName = `é"; x=(1).txt`;
      const item = yield* put(server, { contents, fileName });

      const { headers, status } = yield* request(
        server,
        "GET",
        filePath(item.versions[0].sha256, fileName)
      );

      assert.strictEqual(status, 200);

      assert.strictEqual(
        headers["content-disposition"],
        `inline; filename="___ x__1_.txt"; filename*=UTF-8''%C3%A9%22%3B%20x%3D%281%29.txt`
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("find nothing through bad hashes, paths or deleted items", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const item = yield* put(server, { contents });
      const [{ sha256 }] = item.versions;

      for (const path of [
        `/f/${sha256.slice(0, 15)}/a`,
        `/f/${sha256}0/a`,
        `/f/${sha256.toUpperCase()}/a`,
        "/f/..%2f..%2f..%2fcarryall.db/a",
        "/f/%2e%2e/carryall.db",
        "/..%2fcarryall.db/latest",
        "/../carryall.db",
        "/koma/latest",
        `/f/${"0".repeat(64)}/a`,
      ]) {
        assert.strictEqual(
          (yield* request(server, "GET", path)).status,
          404,
          path
        );
      }

      const path = filePath(sha256, "any name at all");
      assert.strictEqual((yield* request(server, "GET", path)).status, 200);
      yield* server.api.items.remove({ params: { id: item.id } });
      assert.strictEqual((yield* request(server, "GET", path)).status, 404);
    }).pipe(Effect.provide(TestPlatform))
  );
});
