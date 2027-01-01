import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import {
  TestPlatform,
  alias,
  put,
  request,
  startServer,
  temporaryFolder,
} from "./harness.ts";

describe("the web page", () => {
  it.effect("is served beside the API and the links", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const web = yield* temporaryFolder;
      yield* fs.makeDirectory(`${web}/assets`);
      yield* fs.writeFileString(`${web}/index.html`, "<main></main>");
      yield* fs.writeFileString(`${web}/assets/app-1.js`, "run()");

      const server = yield* startServer(yield* temporaryFolder, {
        CARRYALL_WEB_DIR: web,
      });

      yield* put(server, { contents: "newest", target: alias("koma") });

      for (const path of ["/", "/i/some-item", "/index.html"]) {
        const page = yield* request(server, "GET", path);
        assert.strictEqual(page.status, 200, path);
        assert.strictEqual(page.body, "<main></main>");
        assert.include(page.headers["content-type"], "text/html");
        assert.strictEqual(page.headers["cache-control"], "no-cache");

        assert.match(
          page.headers["content-security-policy"] ?? "",
          /^default-src 'none'; script-src 'self';/u
        );
      }

      const script = yield* request(server, "GET", "/assets/app-1.js");
      assert.strictEqual(script.body, "run()");
      assert.include(script.headers["content-type"], "javascript");
      assert.include(script.headers["cache-control"], "immutable");

      const latest = yield* request(server, "GET", "/koma/latest");
      assert.strictEqual(latest.body, "newest");

      for (const path of ["/nope", "/assets/nope.js", "/api/nope", "/..%2fx"]) {
        assert.strictEqual(
          (yield* request(server, "GET", path)).status,
          404,
          path
        );
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("is the new one after an update with the same size and date", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const web = yield* temporaryFolder;
      const index = `${web}/index.html`;

      const server = yield* startServer(yield* temporaryFolder, {
        CARRYALL_WEB_DIR: web,
      });

      yield* fs.writeFileString(index, "<p>old</p>");
      yield* fs.utimes(index, 1, 1);
      const { etag = "" } = (yield* request(server, "GET", "/")).headers;

      yield* fs.writeFileString(index, "<p>new</p>");
      yield* fs.utimes(index, 1, 1);

      for (const path of ["/", "/i/some-item"]) {
        const page = yield* request(server, "GET", path, {
          headers: { "if-none-match": etag },
        });

        assert.strictEqual(page.status, 200, path);
        assert.strictEqual(page.body, "<p>new</p>");
      }
    }).pipe(Effect.provide(TestPlatform))
  );
});
