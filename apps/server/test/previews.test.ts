import { UploadId } from "@carryall/contracts/domain";
import { pagePath, thumbnailPath } from "@carryall/contracts/routes";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Scope } from "effect";
import { TestClock } from "effect/testing";

import {
  TestPlatform,
  eventually,
  filesIn,
  inDatabase,
  put,
  request,
  settled,
  startServer,
  temporaryFolder,
} from "./harness.ts";
import type { TestServer } from "./harness.ts";
import { dense, made, pdf, screenshot } from "./processing/fixtures.ts";

const line = [{ text: "Gateway timeout on relay", x: 100, y: 500 }];

const blank = [{ text: "nothing here", x: 100, y: 100 }];

const search = (server: TestServer, q: string) =>
  server.api.system.search({ query: { q } });

const toolsReading = Effect.fnUntraced(function* toolsReading(folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const found: string[] = [];

  for (const name of yield* fs.readDirectory("/proc")) {
    if (/^\d+$/u.test(name)) {
      const command = yield* fs
        .readFileString(`/proc/${name}/cmdline`)
        .pipe(Effect.orElseSucceed(() => ""));

      if (command.includes(folder)) {
        found.push(command);
      }
    }
  }

  return found;
});

const untilReading = (folder: string) =>
  eventually(toolsReading(folder), (found) =>
    found.some((command) => command.includes("tesseract"))
  );

describe("previews", { timeout: 120_000 }, () => {
  it.effect("and matches arrive for a screenshot, a PDF and a video", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const picture = yield* put(server, {
        contents: yield* screenshot(line),
        fileName: "phone.png",
        mediaType: "image/png",
      });

      const document = yield* put(server, {
        contents: pdf([blank, blank, blank, line]),
        fileName: "manual.pdf",
        mediaType: "application/pdf",
      });

      const video = yield* put(server, {
        contents: yield* made("mp4", "ffmpeg", (file) => [
          "-f",
          "lavfi",
          "-i",
          "testsrc=size=320x180:duration=0.5",
          "-pix_fmt",
          "yuv420p",
          file,
        ]),
        fileName: "clip.mp4",
        mediaType: "video/mp4",
      });

      const paths = [pagePath(document.id, 1, 4)];

      yield* eventually(
        server.api.items.get({ params: { id: document.id } }),
        ({ versions }) => versions[0].pageCount === 4
      );

      for (const { id } of [picture, document, video]) {
        const { versions } = yield* settled(server, id);
        assert.strictEqual(versions[0].thumbnail, "ready");
        paths.push(thumbnailPath(id, 1));
      }

      for (const path of paths) {
        const { body, headers, status } = yield* request(server, "GET", path);
        assert.strictEqual(status, 200);
        assert.match(body, /^RIFF.{4,}WEBP/su);
        assert.strictEqual(headers["content-type"], "image/webp");
        assert.strictEqual(headers["x-content-type-options"], "nosniff");
        assert.match(headers["content-security-policy"] ?? "", /^sandbox;/u);

        assert.strictEqual(
          headers["cross-origin-resource-policy"],
          "same-origin"
        );

        const stranger = yield* request(server, "GET", path, {
          headers: { "x-forwarded-for": "100.64.0.99" },
        });

        assert.strictEqual(stranger.status, 403);
      }

      const hits = yield* eventually(
        search(server, "gateway time"),
        ({ length }) => length === 2
      );

      assert.deepStrictEqual(
        hits.map(({ itemId, matches: [{ hit, page, source }] }) => [
          itemId,
          source,
          page,
          hit,
        ]),
        [
          [document.id, "pdf", 4, "Gateway time"],
          [picture.id, "image", null, "Gateway time"],
        ]
      );

      for (const { matches } of hits) {
        const [{ box }] = matches;
        assert.isOk(box);
        assert.closeTo(box.x, 100 / 612, 0.01);
        assert.closeTo(box.x + box.width, 252 / 612, 0.01);
        assert.closeTo(box.y + box.height, 1 - 500 / 792, 0.01);
      }

      const missing = [
        ...["0", "9999", "-1", "1.5", "x"].map(
          (page) => `/api/items/${document.id}/versions/1/pages/${page}`
        ),
        pagePath(document.id, 2, 1),
        pagePath(picture.id, 1, 1),
        pagePath(video.id, 1, 1),
        thumbnailPath(document.id, 2),
        "/api/items/nope/versions/1/thumbnail",
      ];

      for (const path of missing) {
        const { status } = yield* request(server, "GET", path);
        assert.strictEqual(status, 404, path);
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("are made for files from before an upgrade", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const contents = pdf([line]);

      const { id } = yield* Effect.gen(function* before() {
        const server = yield* startServer(folder);
        const item = yield* put(server, { contents, fileName: "old.pdf" });
        yield* eventually(search(server, "gateway"), (hits) => hits.length > 0);

        return item;
      }).pipe(Effect.scoped);

      yield* inDatabase(folder, (database) => {
        for (const statement of [
          "DROP TRIGGER versionAdded",
          "DROP TRIGGER versionRemoved",
          "DROP TABLE passages",
          "DROP TABLE passageWords",
          "DROP TABLE steps",
          "DROP TABLE blobs",
          "ALTER TABLE versions DROP COLUMN folder",
          "ALTER TABLE uploads DROP COLUMN folder",
          "ALTER TABLE uploads DROP COLUMN result",
          "DELETE FROM effect_sql_migrations WHERE migration_id >= 2",
        ]) {
          database.run(statement);
        }
      });

      const server = yield* startServer(folder);

      yield* eventually(search(server, "gateway"), (hits) => hits.length > 0);
      const { versions } = yield* settled(server, id);
      assert.strictEqual(versions[0].thumbnail, "ready");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("are queued for the new file only", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const old = yield* put(server, { contents: "old words" });
      yield* eventually(search(server, "old"), (hits) => hits.length > 0);

      yield* inDatabase(folder, (database) =>
        database.run("DELETE FROM steps")
      );

      yield* server.api.uploads
        .finish({
          params: { id: UploadId.make("nope") },
          payload: { sha256: null },
        })
        .pipe(Effect.flip);

      const added = yield* put(server, { contents: "new words" });
      yield* eventually(search(server, "new"), (hits) => hits.length > 0);

      const queued = yield* inDatabase(folder, (database) =>
        database.query("SELECT DISTINCT sha256 FROM steps").all()
      );

      assert.deepStrictEqual(queued, [{ sha256: added.versions[0].sha256 }]);
      assert.notStrictEqual(old.id, added.id);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("stop their tools when the server stops", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const running = yield* Scope.make();

      const server = yield* startServer(folder).pipe(
        Effect.provideService(Scope.Scope, running)
      );

      yield* put(server, { contents: yield* screenshot(dense) });
      yield* untilReading(folder);

      const closing = yield* Scope.close(running, Exit.void).pipe(
        Effect.forkChild
      );

      yield* eventually(
        TestClock.adjust("1 second").pipe(
          Effect.andThen(Effect.sync(() => closing.pollUnsafe()))
        ),
        (exit) => exit !== undefined
      );

      assert.deepStrictEqual(yield* toolsReading(folder), []);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("leave nothing behind for an item deleted while it is read", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const { id } = yield* put(server, { contents: yield* screenshot(dense) });
      yield* untilReading(folder);
      yield* server.api.items.remove({ params: { id } });

      yield* eventually(filesIn(`${folder}/derived`), (files) =>
        files.every((name) => name === "temporary")
      );

      yield* put(server, { contents: "still working" });
      yield* eventually(search(server, "still"), (hits) => hits.length > 0);

      const rows = yield* inDatabase(folder, (database) =>
        database.query("SELECT DISTINCT sha256 FROM steps").all()
      );

      assert.strictEqual(rows.length, 1);
      assert.deepStrictEqual(yield* search(server, "relay"), []);
    }).pipe(Effect.provide(TestPlatform))
  );
});
