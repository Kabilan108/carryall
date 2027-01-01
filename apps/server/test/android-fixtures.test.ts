import { assert, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { TestClock } from "effect/testing";

import { prepare } from "../dev/android-fixtures.ts";
import { startServer, temporaryFolder, TestPlatform } from "./harness.ts";

it.effect(
  "prepares a fresh multi-day Android gallery and refuses to overwrite it",
  () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* temporaryFolder;
      const day = 86_400_000;
      const now = 400 * day;
      yield* TestClock.setTime(now);
      const path = yield* prepare(directory);
      assert.strictEqual(
        Number((yield* fs.stat(path)).size),
        512 * 1024 * 1024
      );

      assert.isTrue(yield* Effect.isFailure(prepare(directory)));

      const server = yield* startServer(`${directory}/server`);
      const { items } = yield* server.api.items.list({ query: {} });
      assert.isNotNull(items);
      assert.lengthOf(items, 1000);
      assert.strictEqual(items[0]?.updatedAt, now);
      assert.strictEqual(items[0]?.name, "0000-PXL_142210.jpg");
      assert.strictEqual(items.at(-1)?.updatedAt, now - 999 * 720_000);
      assert.strictEqual(items.filter((item) => item.kept).length, 200);
      assert.strictEqual(new Set(items.map((item) => item.name)).size, 1000);
      assert.isTrue(items.some(({ name }) => name.endsWith("-relay-box.md")));
      assert.includeMembers(
        [...new Set(items.map((item) => item.versions[0].mediaType))],
        [
          "image/jpeg",
          "image/png",
          "application/pdf",
          "video/mp4",
          "audio/mp4",
          "text/csv",
        ]
      );
    }).pipe(Effect.provide(TestPlatform)),
  60_000
);
