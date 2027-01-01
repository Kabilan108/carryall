import type { Box } from "@carryall/contracts/domain";
import { ItemId } from "@carryall/contracts/domain";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Blobs } from "../../src/blobs.ts";
import { Search } from "../../src/processing/search.ts";
import { TestPlatform, temporaryFolder } from "../harness.ts";
import { pdf, screenshot, sidewaysPhoto } from "./fixtures.ts";
import { start } from "./harness.ts";

const pageWidth = 612;

const pageHeight = 792;

const line = [{ text: "Gateway timeout on relay", x: 100, y: 500 }];

const assertSurrounds = (
  box: Box | null | undefined,
  [left, right]: readonly [number, number],
  [width, height] = [pageWidth, pageHeight],
  baseline = 500
) => {
  assert.isOk(box);
  const top = 1 - baseline / height;
  assert.closeTo(box.x, left / width, 0.01);
  assert.closeTo(box.x + box.width, right / width, 0.01);
  assert.isBelow(box.y, top - 10 / height);
  assert.isAbove(box.y, top - 22 / height);
  assert.isAbove(box.y + box.height, top - 0.004);
  assert.isBelow(box.y + box.height, top + 8 / height);
};

const gateway = [100, 181] as const;

const timeout = [186, 252] as const;

const gatewayTimeout = [100, 252] as const;

describe("search", { timeout: 60_000 }, () => {
  it.effect("finds words in PDFs and says where they are", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);
      const blank = [{ text: "nothing here", x: 100, y: 100 }];
      yield* settled(yield* add(pdf([blank, blank, blank, line, blank])));

      const [match, ...others] = (yield* find("TIMEO"))[0]?.matches ?? [];
      assert.deepStrictEqual(others, []);
      assert.isOk(match);
      assert.strictEqual(match.source, "pdf");
      assert.strictEqual(match.page, 4);

      assert.deepStrictEqual(
        [match.before, match.hit, match.after],
        ["Gateway ", "timeo", "ut on relay"]
      );

      assertSurrounds(match.box, timeout);
      const together = (yield* find("gateway time"))[0]?.matches[0];
      assert.isOk(together);
      assert.strictEqual(together.hit, "Gateway time");
      assertSurrounds(together.box, gatewayTimeout);
      const apart = (yield* find("gateway relay"))[0]?.matches[0];
      assertSurrounds(apart?.box, gateway);
      assert.deepStrictEqual(yield* find("gateway missing"), []);
      assert.deepStrictEqual(yield* find("ateway"), []);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("finds words on different pages, best page first", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);

      const document = pdf(
        [
          "Invoice from Acme",
          "nothing here",
          "due in March",
          "march invoice total",
          "invoice copy",
        ].map((text) => [{ text, x: 100, y: 500 }])
      );

      yield* settled(yield* add(document));
      yield* settled(yield* add(pdf([[{ text: "invoice", x: 9, y: 9 }]])));
      const hits = yield* find("invoice march");
      assert.strictEqual(hits.length, 1);

      assert.deepStrictEqual(
        hits[0]?.matches.map(({ hit, page }) => [page, hit]),
        [
          [4, "invoice"],
          [1, "Invoice"],
          [3, "March"],
          [5, "invoice"],
        ]
      );

      assert.strictEqual((yield* find("acme mar"))[0]?.matches.length, 3);
      assert.deepStrictEqual(yield* find("invoice march missing"), []);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("never shows another file's text when an id is used again", () =>
    Effect.gen(function* test() {
      const { add, blobs, settled, sql } = yield* start(yield* temporaryFolder);

      yield* settled(yield* add("relay original", "one.txt"));

      const swap = Effect.gen(function* swap() {
        yield* sql`DELETE FROM versions`;
        yield* settled(yield* add("relay secret", "two.txt"));
      }).pipe(Effect.orDie);

      const slowSql = new Proxy(sql, {
        apply: (target, _self, args: [TemplateStringsArray, ...string[]]) => {
          const statement = target(...args);

          return args[0].join("").includes("text, boxes FROM passages")
            ? swap.pipe(Effect.andThen(statement))
            : statement;
        },
      });

      const { find } = yield* Search.pipe(
        Effect.provide(
          Search.layer.pipe(
            Layer.provide([
              Layer.succeed(Blobs, blobs),
              Layer.succeed(SqlClient.SqlClient, slowSql),
            ])
          )
        )
      );

      assert.deepStrictEqual(yield* find("relay"), []);
      const ids = yield* sql`SELECT id FROM passages`;
      assert.deepStrictEqual(
        ids.map(({ id }) => id),
        [1]
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("reads coloured and overtyped terminal output", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);

      yield* settled(
        yield* add(
          "\u001B]0;title\u0007\u001B[1;31mERROR\u001B[0m relay\u001B(B N\bNA\bAME 10%\b\b\b 20%"
        )
      );

      const match = (yield* find("error"))[0]?.matches[0];
      assert.isOk(match);
      assert.strictEqual(match.before, "");
      assert.strictEqual(match.hit, "ERROR");
      assert.strictEqual(match.after, " relay NAME 10 20%");
      assert.deepStrictEqual(yield* find("31merror"), []);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("places words on turned and cropped pages", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);
      const cropped = "/CropBox [50 300 450 600]";
      const crop = yield* add(pdf([line], { page: cropped }), "crop");
      yield* settled(crop);

      assertSurrounds(
        (yield* find("timeout"))[0]?.matches[0]?.box,
        [136, 202],
        [400, 300],
        200
      );

      yield* settled(yield* add(pdf([line], { page: "/Rotate 90" })));
      const box = (yield* find("timeout"))[0]?.matches[0]?.box;
      assert.isOk(box);
      assert.closeTo(box.y, 186 / pageWidth, 0.01);
      assert.closeTo(box.y + box.height, 252 / pageWidth, 0.01);
      assert.closeTo(box.x + box.width / 2, 505 / pageHeight, 0.01);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("finds words in screenshots and sideways photos", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);
      yield* settled(yield* add(yield* screenshot(line)));
      yield* settled(yield* add(yield* sidewaysPhoto(line)));
      const hits = yield* find("gateway timeout");
      assert.strictEqual(hits.length, 2);

      for (const { matches } of hits) {
        assert.strictEqual(matches[0].source, "image");
        assert.isNull(matches[0].page);
        assertSurrounds(matches[0].box, gatewayTimeout);
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("finds words in text whatever its encoding or accents", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);
      const long = `${"filler ".repeat(50)}the Résumé\n  arrived ${"filler ".repeat(50)}`;
      yield* settled(yield* add(long));
      const utf16 = Buffer.from("\uFEFFзаметка naïve", "utf16le");
      yield* settled(yield* add(new Uint8Array(utf16)));
      yield* settled(
        yield* add(new Uint8Array(Buffer.from("caf\u00E9", "latin1")))
      );
      yield* settled(yield* add(`binary\0resume`));
      const hits = yield* find("resume arr");
      assert.strictEqual(hits.length, 1);
      const match = hits[0]?.matches[0];
      assert.isOk(match);
      assert.strictEqual(match.hit, "Résumé arr");
      assert.isTrue(match.before.endsWith("filler the "));
      assert.isTrue(match.after.startsWith("ived filler"));
      assert.isBelow(match.before.length, 90);
      assert.isBelow(match.after.length, 90);
      assert.isNull(match.box);

      for (const query of ["ЗАМ", "naive", "café", "cafe"]) {
        assert.strictEqual((yield* find(query)).length, 1, query);
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("returns a text file around the place it matched", () =>
    Effect.gen(function* test() {
      const { add, foundText, settled } = yield* start(yield* temporaryFolder);
      const far = `${"filler ".repeat(40_000)}relay\n  timeout ${"tail ".repeat(40_000)}`;

      const files = [
        [`pretimeout ${"x".repeat(100)} timeout`, "timeout"],
        ["\u001B[31mERROR\u001B[0m relay", "error"],
        [new Uint8Array(Buffer.from("un caf\u00E9", "latin1")), "cafe"],
        [
          new Uint8Array(Buffer.from("\uFEFFзаметка naïve", "utf16le")),
          "naive",
        ],
        [`x${" ".repeat(300_000)}y`, "x y"],
        [far, "relay timeout"],
        ["a 🆐 b", "d"],
        ["𝐀 10 m² is ½ ﬁle cafe\u0301s", "m2"],
        ["𝐀 10 m² is ½ ﬁle cafe\u0301s", "f"],
        ["𝐀 10 m² is ½ ﬁle cafe\u0301s", "cafe"],
      ] as const;

      const found = [];

      for (const [index, [contents, query]] of files.entries()) {
        yield* settled(yield* add(contents));
        const number = index + 1;
        const id = ItemId.make(`item-${number}`);
        found.push(yield* foundText(id, number, query));
      }

      assert.deepStrictEqual(
        found.slice(0, 4).map(({ after, before, hit }) => [before, hit, after]),
        [
          [`pretimeout ${"x".repeat(100)} `, "timeout", ""],
          ["", "ERROR", " relay"],
          ["un ", "café", ""],
          ["заметка ", "naïve", ""],
        ]
      );

      const [spaces, around, ...signs] = found.slice(4);

      assert.deepStrictEqual(
        signs.map(({ after, before, hit }) => [before, hit, after]),
        [
          ["a ", "🆐", " b"],
          ["𝐀 10 ", "m²", " is ½ ﬁle cafe\u0301s"],
          ["𝐀 10 m² is ½ ", "ﬁ", "le cafe\u0301s"],
          ["𝐀 10 m² is ½ ﬁle ", "cafe\u0301", "s"],
        ]
      );

      assert.isOk(spaces);
      assert.isOk(around);
      assert.strictEqual(spaces.hit.length, 1000);
      assert.isTrue(spaces.partial);
      assert.strictEqual(around.hit, "relay\n  timeout");
      assert.isTrue(around.before.endsWith("filler "));
      assert.strictEqual(around.before.length, 100_000);
      assert.strictEqual(around.after.length, 100_000);

      const missing = yield* foundText(
        ItemId.make("item-1"),
        1,
        "elsewhere"
      ).pipe(Effect.flip);

      assert.strictEqual(missing._tag, "NotFound");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("finds the parts of file names", () =>
    Effect.gen(function* test() {
      const { add, find } = yield* start(yield* temporaryFolder);
      yield* add("\0a", "koma-release.apk");
      yield* add("\0b", "Screenshot_20261223.final2draft.png");
      yield* add("\0c", "prerelease.txt");

      for (const query of ["koma-rel", "REL kom", "apk", "koma release.apk"]) {
        const hits = yield* find(query);

        assert.deepStrictEqual(
          hits.map(({ itemId }) => String(itemId)),
          ["item-1"],
          query
        );
      }

      for (const query of ["2026", "final", "final2", "draft", "2draft"]) {
        assert.strictEqual((yield* find(query))[0]?.version, 2, query);
      }

      assert.deepStrictEqual(yield* find("koma missing"), []);
      assert.deepStrictEqual(yield* find("oma"), []);

      assert.deepStrictEqual(
        (yield* find("rel"))[0]?.matches.map(
          ({ after, before, hit, source }) => [source, before, hit, after]
        ),
        [["name", "koma-", "rel", "ease.apk"]]
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("returns each item once, newest first, by its newest match", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);
      yield* add("relay one", "a.txt", "first");
      yield* settled(yield* add("relay two", "b.txt", "first"));
      yield* add("other", "c.txt", "first");
      yield* settled(yield* add("relay three", "relay.txt", "second"));
      yield* settled(yield* add("relay one", "again.txt", "third"));

      assert.deepStrictEqual(
        (yield* find("relay")).map(({ itemId, matches, version }) => [
          String(itemId),
          version,
          matches.map(({ source }) => source),
        ]),
        [
          ["third", 5, ["text"]],
          ["second", 4, ["name", "text"]],
          ["first", 2, ["text"]],
        ]
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("treats hostile searches as plain words", () =>
    Effect.gen(function* test() {
      const { add, find, settled } = yield* start(yield* temporaryFolder);
      yield* settled(yield* add("alpha beta AND near column"));

      for (const query of [
        "",
        " ",
        '"',
        '"""*',
        "*",
        "^",
        "\0",
        "\uD800",
        "'; DROP TABLE passages; --",
        "alpha OR zzz",
        "alpha NOT beta",
        "text : alpha",
        "{text} : alpha",
        "½ \u{1F600} ﷺ",
        "(".repeat(5000),
        "[a-z]+(",
      ]) {
        assert.deepStrictEqual(yield* find(query), [], query);
      }

      for (const query of [
        '"alpha"',
        "alpha*",
        "-alpha",
        "+(alpha)",
        "alpha AND beta",
        "NEAR(alpha beta)",
        "alpha ".repeat(5000),
      ]) {
        assert.strictEqual((yield* find(query)).length, 1, query);
      }
    }).pipe(Effect.provide(TestPlatform))
  );
});
