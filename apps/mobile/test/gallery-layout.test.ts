import { entryOf, noFilters } from "@carryall/client/view/listing";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";

import {
  alias,
  eventually,
  put,
  startServer,
  temporaryFolder,
  TestPlatform,
} from "../../server/test/harness.ts";
import { dayAt, galleryLayout } from "../src/gallery-layout.ts";
import { mobileApp } from "../src/platform.ts";

it.effect(
  "lays out partial rows per day and finds the day at either end of a drag",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const entries = yield* Effect.forEach(
        ["a", "b", "c", "d", "e", "f", "g", "h"],
        (contents) =>
          put(server, { contents }).pipe(
            Effect.map((item) => entryOf(item, item.versions[0]))
          )
      );

      const groups = [
        {
          day: 3,
          name: "Today",
          note: "Deletes in 5 days",
          entries: entries.slice(0, 4),
        },
        { day: 2, name: "Yesterday", note: "", entries: entries.slice(4, 5) },
        { day: 1, name: "Friday", note: "", entries: entries.slice(5) },
      ];

      const { headers, height, offsets, rows } = galleryLayout(groups, 400, 1);
      assert.deepStrictEqual(headers, [0, 3, 5]);
      assert.deepStrictEqual(
        rows.map(({ content }) =>
          "day" in content ? content.name : content.length
        ),
        ["Today", 3, 1, "Yesterday", 1, "Friday", 3]
      );
      assert.deepStrictEqual(
        offsets,
        headers.map((index) => rows[index]?.offset)
      );

      let position = 0;

      for (const [index, row] of rows.entries()) {
        assert.strictEqual(row.index, index);
        assert.strictEqual(row.offset, position);
        position += row.length;
      }

      assert.strictEqual(position, height);
      assert.strictEqual(dayAt(offsets, 0), 0);
      assert.strictEqual(dayAt(offsets, height), 2);

      for (const [index, offset] of offsets.entries()) {
        assert.strictEqual(dayAt(offsets, offset - 1), Math.max(0, index - 1));
        assert.strictEqual(dayAt(offsets, offset), index);
      }

      const large = galleryLayout(groups, 320, 2);
      assert.deepStrictEqual(large.headers, [0, 5, 7]);
      assert.isAbove(large.height, height);
      assert.isAbove(large.rows[0]?.length ?? 0, large.rows[5]?.length ?? 0);
    }).pipe(Effect.provide(TestPlatform))
);

it.effect(
  "keeps results during refresh and selects the older version with a text hit",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = alias("report");

      const first = yield* put(server, {
        contents: "an apricot tree",
        fileName: "spring.txt",
        target,
      });

      yield* put(server, {
        contents: "a pear tree",
        fileName: "summer.txt",
        target,
      });

      yield* eventually(
        server.api.system.search({ query: { q: "apricot" } }),
        (hits) => hits.length > 0
      );

      const app = mobileApp(server.url);
      const registry = yield* AtomRegistry.AtomRegistry;
      registry.mount(app.onScreen);
      registry.set(app.retry, undefined);
      yield* eventually(
        Effect.sync(() => registry.get(app.listing)),
        ({ revision }) => revision !== null
      );

      registry.set(app.query, "apricot");
      assert.isTrue(registry.get(app.onScreen).waiting);
      yield* eventually(
        Effect.sync(() => registry.get(app.onScreen)),
        ({ waiting }) => !waiting
      );

      registry.set(app.filters, {
        ...noFilters,
        from: "sietch",
        addedBy: "you",
      });
      const result = registry.get(app.onScreen).groups[0]?.entries[0];
      assert.isDefined(result);
      assert.strictEqual(result.version.fileName, "spring.txt");
      assert.strictEqual(result.match?.hit, "apricot");

      registry.refresh(app.searchAnswer);
      assert.isTrue(registry.get(app.searchAnswer).waiting);
      assert.strictEqual(registry.get(app.onScreen).total, 1);
      yield* eventually(
        Effect.sync(() => registry.get(app.searchAnswer)),
        ({ waiting }) => !waiting
      );

      registry.set(app.selection, { id: first.id, version: null });
      assert.strictEqual(registry.get(app.selected)?.version.number, 1);
      assert.strictEqual(registry.get(app.selected)?.match?.hit, "apricot");

      registry.set(app.filters, { ...noFilters, addedBy: "agent" });
      assert.isNull(registry.get(app.selected));
      assert.strictEqual(registry.get(app.onScreen).total, 0);
    }).pipe(Effect.provide([TestPlatform, AtomRegistry.layer]))
);
