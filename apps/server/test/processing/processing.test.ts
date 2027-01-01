import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { TestPlatform, eventually, temporaryFolder } from "../harness.ts";
import { dense, lockedPdf, pdf, screenshot } from "./fixtures.ts";
import { start } from "./harness.ts";

describe("processing", { timeout: 60_000 }, () => {
  it.effect("continues after a restart without repeating failures", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const picture = yield* screenshot(dense);

      const { locked, slow } = yield* Effect.gen(function* interrupted() {
        const { add, settled, stepsOf } = yield* start(folder);
        const broken = yield* add(lockedPdf);
        yield* settled(broken);
        const dark = yield* add(picture);

        yield* eventually(
          stepsOf(dark),
          (rows) =>
            rows.length === 4 &&
            rows.every(
              ({ name, state }) => (name === "text") === (state === "started")
            )
        );

        return { locked: broken, slow: dark };
      }).pipe(Effect.scoped);

      const { find, settled, stepsOf } = yield* start(folder);
      yield* settled(slow);

      assert.deepStrictEqual(
        (yield* stepsOf(slow)).map(({ attempts, name, state }) => [
          name,
          state,
          attempts,
        ]),
        [
          ["thumbnail", "done", 1],
          ["pages", "none", 1],
          ["length", "none", 1],
          ["text", "done", 2],
        ]
      );

      assert.strictEqual((yield* find("relay")).length, 1);

      assert.isTrue(
        (yield* stepsOf(locked)).every(
          ({ attempts, name, state }) =>
            attempts === 1 && state === (name === "length" ? "none" : "failed")
        )
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("ignores the result of a claim that was replaced", () =>
    Effect.gen(function* test() {
      const { add, settled, sql, stepsOf } = yield* start(
        yield* temporaryFolder
      );

      const picture = yield* screenshot(dense);
      const first = yield* add(picture);
      const second = yield* add(new Uint8Array([...picture, 0]));

      for (const sha256 of [first, second]) {
        yield* eventually(stepsOf(sha256), (rows) =>
          rows.some(({ name, state }) => name === "text" && state === "started")
        );
      }

      yield* sql`UPDATE steps SET claim = 'newer' WHERE name = 'text'`;
      const next = yield* add("handled once a worker is free");
      yield* settled(next);

      const states = yield* sql`SELECT state FROM steps
        WHERE name = 'text' AND sha256 <> ${next}`;

      assert.deepStrictEqual(
        states.map(({ state }) => state),
        ["started", "started"]
      );

      const passages = yield* sql`SELECT sha256 FROM passages`;

      assert.deepStrictEqual(
        passages.map(({ sha256 }) => sha256),
        [next]
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("gives up on a file that keeps stopping the server", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      const sha256 = yield* Effect.gen(function* crash() {
        const { add, settled, sql } = yield* start(folder);
        const added = yield* add("relay");
        yield* settled(added);
        yield* sql`UPDATE steps SET state = 'started', attempts = 3 WHERE name = 'text'`;

        return added;
      }).pipe(Effect.scoped);

      const { settled } = yield* start(folder);
      assert.strictEqual((yield* settled(sha256)).text, "failed");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("runs a step that was added later over old files", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      const sha256 = yield* Effect.gen(function* before() {
        const { add, settled, sql } = yield* start(folder);
        const added = yield* add("relay");
        yield* settled(added);
        yield* sql`DELETE FROM steps WHERE name = 'text'`;
        yield* sql`DELETE FROM passages`;

        return added;
      }).pipe(Effect.scoped);

      const { find, settled } = yield* start(folder);
      yield* settled(sha256);
      assert.strictEqual((yield* find("relay")).length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("handles equal contents once and forgets removed ones", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const server = yield* start(yield* temporaryFolder);
      const { add, find, folderOf, processing, settled, sql, stepsOf } = server;
      const document = pdf([[{ text: "relay", x: 100, y: 400 }]]);
      const sha256 = yield* add(document, "one.pdf");
      yield* settled(sha256);
      const [before] = yield* sql`SELECT value FROM revision`;
      assert.strictEqual(before?.value, 2);
      yield* add(document, "two.pdf");
      yield* settled(yield* add("another"));
      const [after] = yield* sql`SELECT value FROM revision`;
      assert.strictEqual(after?.value, 3);
      const rows = yield* stepsOf(sha256);
      assert.isTrue(rows.every(({ attempts }) => attempts === 1));
      assert.strictEqual((yield* find("relay")).length, 2);
      yield* sql`DELETE FROM versions WHERE fileName = 'one.pdf'`;
      assert.strictEqual((yield* find("relay")).length, 1);
      yield* sql`DELETE FROM versions WHERE fileName = 'two.pdf'`;
      assert.deepStrictEqual(yield* stepsOf(sha256), []);

      const left = yield* sql`SELECT rowid FROM passageWords
        WHERE passageWords MATCH 'relay'`;

      assert.deepStrictEqual(left, []);
      yield* Effect.flip(processing.page(sha256, 1));
      yield* fs.remove(folderOf(sha256), { recursive: true });
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("leaves nothing behind for a file removed while it is read", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const server = yield* start(yield* temporaryFolder);
      const { add, folderOf, settled, sql, stepsOf } = server;
      const sha256 = yield* add(yield* screenshot(dense));

      yield* eventually(stepsOf(sha256), (rows) =>
        rows.some(({ name, state }) => name === "text" && state === "started")
      );

      yield* sql`DELETE FROM versions`;
      yield* settled(yield* add("next"));

      yield* eventually(fs.exists(folderOf(sha256)), (exists) => !exists);
      assert.strictEqual((yield* sql`SELECT * FROM passages`).length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );
});
