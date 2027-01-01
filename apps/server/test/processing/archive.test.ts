import { ArchiveContents } from "@carryall/contracts/domain";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { TestPlatform, temporaryFolder } from "../harness.ts";
import { run } from "./fixtures.ts";
import { start } from "./harness.ts";

const makeFolder = Effect.fnUntraced(function* makeFolder() {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();

  yield* fs.makeDirectory(`${folder}/my photos/2026 trip/deep`, {
    recursive: true,
  });

  yield* fs.writeFileString(`${folder}/my photos/2026 trip/deep/a.txt`, "1234");
  yield* fs.writeFileString(`${folder}/my photos/2026 trip/b.txt`, "12");
  yield* fs.writeFileString(`${folder}/my photos/no te -> ünï.txt`, "123");
  yield* fs.writeFileString(`${folder}/my photos/page 10.txt`, "");
  yield* fs.writeFileString(`${folder}/my photos/page 9.txt`, "");
  yield* fs.symlink("/etc/passwd", `${folder}/my photos/link`);

  return folder;
});

describe("archives", { timeout: 60_000 }, () => {
  it.effect("list what is at the top of a folder", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { add, processing } = yield* start(yield* temporaryFolder);
      const folder = yield* makeFolder();
      const archive = `${folder}/a.tar.zst`;
      yield* run("tar", ["--zstd", "-cf", archive, "-C", folder, "my photos"]);
      const sha256 = yield* add(yield* fs.readFile(archive));

      const expected = new ArchiveContents({
        entries: [
          { folder: true, name: "2026 trip", size: 6 },
          { folder: false, name: "link", size: 0 },
          { folder: false, name: "no te -> ünï.txt", size: 3 },
          { folder: false, name: "page 9.txt", size: 0 },
          { folder: false, name: "page 10.txt", size: 0 },
        ],
        total: 5,
      });

      assert.deepStrictEqual(yield* processing.contents(sha256), expected);
      assert.deepStrictEqual(yield* processing.contents(sha256), expected);
    }).pipe(Effect.scoped, Effect.provide(TestPlatform))
  );

  it.effect("show an empty folder as empty", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { add, processing } = yield* start(yield* temporaryFolder);
      const folder = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${folder}/nothing`);
      const archive = `${folder}/a.tar.zst`;
      yield* run("tar", ["--zstd", "-cf", archive, "-C", folder, "nothing"]);

      const { entries, total } = yield* processing.contents(
        yield* add(yield* fs.readFile(archive))
      );

      assert.deepStrictEqual([entries, total], [[], 0]);
    }).pipe(Effect.scoped, Effect.provide(TestPlatform))
  );

  it.effect("list several things at the top, and only so many", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { add, processing } = yield* start(yield* temporaryFolder);
      const folder = yield* fs.makeTempDirectoryScoped();

      const names = Array.from({ length: 250 }, (_, index) => `f${index}`);

      for (const name of names) {
        yield* fs.writeFileString(`${folder}/${name}`, "x");
      }

      const archive = `${folder}/a.tar`;
      yield* run("tar", ["-cf", archive, "-C", folder, ...names]);

      const { entries, total } = yield* processing.contents(
        yield* add(yield* fs.readFile(archive))
      );

      assert.strictEqual(total, 250);
      assert.strictEqual(entries.length, 200);
      assert.deepStrictEqual(entries[2], {
        folder: false,
        name: "f2",
        size: 1,
      });
    }).pipe(Effect.scoped, Effect.provide(TestPlatform))
  );

  it.effect("say nothing about files that are not archives", () =>
    Effect.gen(function* test() {
      const { add, processing } = yield* start(yield* temporaryFolder);
      const sha256 = yield* add("just text");

      const missing = yield* processing.contents(sha256).pipe(Effect.flip);
      assert.strictEqual(missing._tag, "NotFound");
    }).pipe(Effect.provide(TestPlatform))
  );
});
