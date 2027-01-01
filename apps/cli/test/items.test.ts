import { assert, layer } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { Bench, Described, reportedBy, write } from "./support.ts";

const Listed = Schema.Array(Described);

const Found = Schema.Array(
  Schema.Struct({
    ...Described.fields,
    matches: Schema.Array(
      Schema.Struct({
        page: Schema.NullOr(Schema.Int),
        source: Schema.String,
        text: Schema.String,
      })
    ),
  })
);

const Removed = Schema.Struct({
  id: Schema.String,
  version: Schema.NullOr(Schema.Int),
});

const add = Effect.fnUntraced(function* add(
  name: string,
  contents: string,
  ...flags: readonly string[]
) {
  const { json } = yield* Bench;
  yield* write(name, contents);

  return yield* json(Described, ["put", name, ...flags]);
});

layer(Bench.layer, { excludeTestServices: true })("carry items", (it) => {
  it.effect("lists newest first and filters", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      const older = yield* add("older.txt", "older");
      const newer = yield* add("newer.txt", "newer", "--keep");
      const all = yield* json(Listed, ["ls"]);
      const kept = yield* json(Listed, ["ls", "--kept"]);
      const here = yield* json(Listed, ["ls", "--from", "TestBox"]);
      const text = yield* run(["ls", "--kept"]);
      const elsewhere = yield* run(["ls", "--from", "nowhere"]);

      assert.isBelow(
        all.findIndex(({ id }) => id === newer.id),
        all.findIndex(({ id }) => id === older.id)
      );

      assert.include(
        kept.map(({ id }) => id),
        newer.id
      );
      assert.notInclude(
        kept.map(({ id }) => id),
        older.id
      );
      assert.strictEqual(here.length, all.length);
      assert.include(text.stdout, `newer.txt  5 B  ${newer.link}\n`);
      assert.strictEqual(elsewhere.stdout, "Nothing here.\n");
    })
  );

  it.effect("finds by name", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      const added = yield* add("quarterly budget.txt", "numbers");
      const [found] = yield* json(Found, ["find", "quarterly", "budg"]);
      const nothing = yield* run(["find", "zebra"]);

      assert.strictEqual(found?.id, added.id);
      assert.strictEqual(found?.matches[0]?.source, "name");
      assert.strictEqual(nothing.stdout, "Nothing found.\n");
      assert.strictEqual(nothing.code, 0);
    })
  );

  it.effect("keeps and stops keeping", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      const { id } = yield* add("keep me.txt", "keep");
      const kept = yield* json(Described, ["keep", id]);
      const released = yield* run(["unkeep", id]);

      assert.isTrue(kept.kept);
      assert.isNull(kept.expiresAt);

      assert.match(
        released.stdout,
        /^keep me\.txt will be deleted on \d{4}-\d\d-\d\d\n$/u
      );
    })
  );

  it.effect("deletes one version, then the item", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      const first = yield* add("log.txt", "one", "--as", "log");
      yield* add("log.txt", "two", "--update", "log");
      const second = yield* run(["rm", "log", "--version", "2"]);
      const [left] = yield* json(Listed, ["ls"]);
      const removed = yield* json(Removed, ["rm", "log"]);
      const gone = yield* reportedBy(["rm", "log"]);

      assert.strictEqual(second.stdout, "Deleted version 2 of log.txt\n");
      assert.strictEqual(left?.version, 1);
      assert.deepStrictEqual(removed, { id: first.id, version: null });
      assert.strictEqual(gone.error.code, "NotFound");
    })
  );

  it.effect("deletes only the linked version", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      const first = yield* add("pinned.txt", "pin one", "--as", "pinned");
      const second = yield* add("pinned.txt", "pin two", "--update", "pinned");
      const removed = yield* json(Removed, ["rm", first.link]);

      assert.deepStrictEqual(removed, { id: first.id, version: 1 });

      const [left] = yield* json(Listed, ["ls"]);
      assert.strictEqual(left?.sha256, second.sha256);
    })
  );

  it.effect("asks which version when a link fits several", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      const first = yield* add("aba.txt", "a side", "--as", "aba");
      yield* add("aba.txt", "b side", "--update", "aba");
      yield* add("aba.txt", "a side", "--update", "aba");
      const refused = yield* reportedBy(["rm", first.link]);
      const kept = yield* json(Described, ["keep", first.link]);

      const outside = yield* reportedBy(["rm", first.link, "--version", "2"]);

      const removed = yield* json(Removed, [
        "rm",
        first.link,
        "--version",
        "1",
      ]);

      const other = yield* json(Removed, ["rm", "aba", "--version", "2"]);

      assert.strictEqual(refused.error.code, "Ambiguous");
      assert.strictEqual(outside.error.code, "NotFound");
      assert.deepStrictEqual(other, { id: first.id, version: 2 });
      assert.include(refused.error.message, "versions 3, 1");
      assert.strictEqual(kept.id, first.id);
      assert.deepStrictEqual(removed, { id: first.id, version: 1 });
    })
  );

  it.effect("changes nothing when a link's name is gone", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      const first = yield* add("gone.txt", "shared by both");
      const second = yield* add("stays.txt", "shared by both", "--keep");
      yield* run(["rm", first.link]);

      for (const command of ["rm", "keep", "unkeep"]) {
        const refused = yield* reportedBy([command, first.link]);
        assert.strictEqual(refused.error.code, "NotFound");
      }

      const kept = yield* json(Listed, ["ls", "--kept"]);
      assert.include(
        kept.map(({ id }) => id),
        second.id
      );
    })
  );

  it.effect("refuses a word that is an ID and an alias of twins", () =>
    Effect.gen(function* test() {
      const one = yield* add("twins.txt", "twins");
      yield* add("twins.txt", "twins", "--as", one.id);
      const refused = yield* reportedBy(["get", one.id, "--to", "twin-copy"]);

      assert.strictEqual(refused.error.code, "Ambiguous");
    })
  );

  it.effect("tells an alias from another item's ID", () =>
    Effect.gen(function* test() {
      const { url } = yield* Bench;
      const named = yield* add("by id.txt", "by id");
      const other = yield* add("by alias.txt", "by alias", "--as", named.id);
      const { json } = yield* Bench;
      const bare = yield* reportedBy(["keep", named.id]);
      const byId = yield* json(Described, ["keep", `${url}/i/${named.id}`]);

      const byNewestId = yield* json(Described, [
        "keep",
        `${url}/i/${named.id}/latest`,
      ]);

      const byAlias = yield* json(Described, [
        "keep",
        `${url}/${named.id}/latest`,
      ]);

      assert.strictEqual(bare.error.code, "Ambiguous");
      assert.strictEqual(byId.id, named.id);
      assert.strictEqual(byNewestId.id, named.id);
      assert.strictEqual(byAlias.id, other.id);
    })
  );

  it.effect("asks for an ID when a link fits several items", () =>
    Effect.gen(function* test() {
      const one = yield* add("twin.txt", "same bytes");
      const two = yield* add("twin.txt", "same bytes");
      const refused = yield* reportedBy(["rm", one.link]);

      assert.notStrictEqual(one.id, two.id);
      assert.strictEqual(refused.error.code, "Ambiguous");
      assert.include(refused.error.message, two.id);
    })
  );

  it.effect("shows the service status", () =>
    Effect.gen(function* test() {
      const { run, url } = yield* Bench;
      const { stdout } = yield* run(["status"]);

      assert.match(
        stdout,
        /^\S+ {2}version \S+\nThis device is testbox\n.+ free\n$/u
      );
      assert.isTrue(stdout.startsWith(url));
    })
  );
});
