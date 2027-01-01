import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { runTool } from "../../src/processing/tool.ts";
import { TestPlatform, temporaryFolder } from "../harness.ts";
import {
  lockedPdf,
  made,
  pdf,
  screenshot,
  sidewaysPhoto,
  swellingPdf,
} from "./fixtures.ts";
import { sizeOf, start } from "./harness.ts";

const line = [{ text: "relay timeout", x: 100, y: 400 }];

const nothing = {
  length: "none",
  pages: "none",
  text: "done",
  thumbnail: "none",
};

describe("steps", { timeout: 60_000 }, () => {
  it.effect("draw pictures of PDFs, photos and videos", () =>
    Effect.gen(function* test() {
      const { add, folderOf, processing, settled, sql } = yield* start(
        yield* temporaryFolder
      );

      const document = yield* add(pdf([line, line]));

      const landscape = yield* add(
        pdf([line], { height: 612, page: "/Rotate 90", width: 792 })
      );

      const photo = yield* add(yield* sidewaysPhoto(line));

      const video = yield* add(
        yield* made("mp4", "ffmpeg", (file) => [
          "-f",
          "lavfi",
          "-i",
          "testsrc=size=1280x720:duration=0.5",
          "-pix_fmt",
          "yuv420p",
          file,
        ])
      );

      assert.deepStrictEqual(yield* settled(document), {
        length: "none",
        pages: "done",
        text: "done",
        thumbnail: "done",
      });

      const sizes = yield* Effect.forEach(
        [document, landscape, photo, video],
        (sha256) =>
          settled(sha256).pipe(
            Effect.andThen(processing.thumbnail(sha256)),
            Effect.flatMap(sizeOf)
          )
      );

      assert.deepStrictEqual(sizes, [
        { height: 829, loader: "webpload", width: 640 },
        { height: 829, loader: "webpload", width: 640 },
        { height: 828, loader: "webpload", width: 640 },
        { height: 360, loader: "webpload", width: 640 },
      ]);

      const fs = yield* FileSystem.FileSystem;

      assert.deepStrictEqual(yield* fs.readDirectory(folderOf(document)), [
        "thumbnail.webp",
      ]);

      const pages = yield* sql`SELECT pageCount FROM blobs ORDER BY rowid`;

      assert.deepStrictEqual(
        pages.map(({ pageCount }) => pageCount),
        [2, 1, null, null]
      );

      const page = yield* processing.page(document, 2);
      assert.deepStrictEqual(yield* sizeOf(page), {
        height: 1553,
        loader: "webpload",
        width: 1200,
      });

      for (const number of [0, 3, -1, 1.5, Number.NaN]) {
        const missing = yield* Effect.flip(processing.page(document, number));
        assert.strictEqual(missing._tag, "NotFound");
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("measure recordings and videos", () =>
    Effect.gen(function* test() {
      const { add, settled, sql } = yield* start(yield* temporaryFolder);

      for (const extension of ["m4a", "mp3", "ogg", "wav", "flac", "aac"]) {
        const sound = yield* made(extension, "ffmpeg", (file) => [
          "-f",
          "lavfi",
          "-i",
          "sine=duration=3",
          file,
        ]);

        const outcome = yield* settled(yield* add(sound));
        assert.strictEqual(outcome.length, "done", extension);
        assert.strictEqual(outcome.thumbnail, "none", extension);
      }

      const lengths = yield* sql`SELECT seconds FROM blobs`;

      assert.deepStrictEqual(
        lengths.map(({ seconds }) => seconds),
        [3, 3, 3, 3, 3, 3]
      );

      const text = yield* settled(yield* add("ID3,Name,First"));
      assert.strictEqual(text.length, "none");
      assert.strictEqual((yield* sql`SELECT 1 FROM passages`).length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("record broken files as failed", () =>
    Effect.gen(function* test() {
      const { add, settled, stepsOf } = yield* start(yield* temporaryFolder);
      const whole = pdf([line, line, line]);

      const failed = {
        length: "none",
        pages: "failed",
        text: "failed",
        thumbnail: "failed",
      };

      const locked = yield* add(lockedPdf);
      const truncated = yield* add(whole.subarray(0, 400));

      const picture = yield* add((yield* screenshot(line)).subarray(0, 40));

      assert.deepStrictEqual(yield* settled(locked), failed);
      assert.deepStrictEqual(yield* settled(truncated), failed);

      assert.deepStrictEqual(yield* settled(picture), {
        ...failed,
        pages: "none",
      });

      assert.isTrue(
        (yield* stepsOf(locked)).every(({ attempts }) => attempts === 1)
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("never draw empty, SVG, HTML or oversized files", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const server = yield* start(yield* temporaryFolder);

      const files = [
        "",
        '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
        "<!doctype html><p>relay",
        "#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n",
        yield* made("png", "vips", (file) => ["black", file, "9000", "7000"]),
      ];

      for (const contents of files) {
        const sha256 = yield* server.add(contents);
        assert.deepStrictEqual(yield* server.settled(sha256), nothing);
        assert.isFalse(yield* fs.exists(server.folderOf(sha256)));
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("read only the first 200 pages of a long PDF", () =>
    Effect.gen(function* test() {
      const { add, find, processing, settled } = yield* start(
        yield* temporaryFolder
      );

      const long = yield* add(
        pdf(
          Array.from({ length: 1000 }, (_, index) => [
            { text: `sheet n${index + 1}`, x: 100, y: 400 },
          ])
        )
      );

      assert.strictEqual((yield* settled(long)).text, "done");
      assert.strictEqual((yield* find("n200"))[0]?.matches[0]?.page, 200);
      assert.deepStrictEqual(yield* find("n201"), []);
      yield* processing.page(long, 1000);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("stop a small PDF that unpacks into far too much text", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);

      assert.isBelow(swellingPdf.length, 60_000);
      const sha256 = yield* add(swellingPdf);
      assert.strictEqual((yield* settled(sha256)).text, "failed");
      const after = yield* add("still working");
      assert.strictEqual((yield* settled(after)).text, "done");
      assert.strictEqual((yield* find("still")).length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("stop a tool that takes too long", () =>
    Effect.gen(function* test() {
      const failure = yield* Effect.flip(runTool("sleep", ["30"], 1));
      assert.strictEqual(failure.reason, "exit code 124");
    }).pipe(Effect.provide(TestPlatform))
  );
});
