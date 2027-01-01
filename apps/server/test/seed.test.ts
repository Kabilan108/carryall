import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { seed } from "../dev/seed.ts";
import { startServer, temporaryFolder, TestPlatform } from "./harness.ts";

const dayMillis = 86_400_000;

const now = 400 * dayMillis;

describe("samples", { timeout: 60_000 }, () => {
  it.effect("fill a server with weeks of files", () =>
    Effect.gen(function* test() {
      yield* TestClock.setTime(now);
      const folder = yield* temporaryFolder;
      const added = yield* seed(folder);
      const server = yield* startServer(folder);
      const { items } = yield* server.api.items.list({ query: {} });
      assert.isNotNull(items);

      const versions = items.flatMap((item) => item.versions);
      assert.strictEqual(versions.length, added);

      assert.deepStrictEqual(
        items.map(({ alias }) => alias).filter((alias) => alias !== null),
        ["garden", "shelf"]
      );

      const ages = versions.map(
        ({ createdAt }) => (now - createdAt) / dayMillis
      );

      assert.isBelow(Math.min(...ages), 1);
      assert.isAbove(Math.max(...ages), 100);

      assert.sameMembers(
        [...new Set(versions.map(({ from }) => from))],
        ["desktop", "laptop", "phone", "tablet"]
      );

      assert.isTrue(versions.some(({ folder: isFolder }) => isFolder));
    }).pipe(Effect.provide(TestPlatform))
  );
});
