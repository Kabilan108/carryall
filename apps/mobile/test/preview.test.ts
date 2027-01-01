import { pictureOf } from "@carryall/client/view/files";
import { foundPlaces } from "@carryall/client/view/search";
import { pagePath } from "@carryall/contracts/routes";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  TestPlatform,
  alias,
  eventually,
  put,
  request,
  startServer,
  temporaryFolder,
} from "../../server/test/harness.ts";
import { pdf } from "../../server/test/processing/fixtures.ts";
import { matchCenter, pageMatch } from "../src/preview-layout.ts";
import { readMarkdown } from "../src/preview-markdown.ts";

const pdfLine = (text: string) => [{ text, x: 100, y: 500 }];

describe("Android previews", () => {
  it("keeps image descriptions and inert HTML, and only offers explicit web and email links", () => {
    const blocks = readMarkdown(
      [
        "![diagram](https://example.com/tracker.png) [go](javascript:alert(1)) [local](file:///data/test) [page](./relative)",
        '[ok](https://example.org) [mail](mailto:me@example.org) <img src="https://example.com/hidden.png">',
        "",
        "<script>alert(1)</script>",
      ].join("\n")
    );

    assert.isNotNull(blocks);
    const spans = blocks.flatMap((block) => block.spans);
    const text = spans.map((span) => span.text).join("");

    assert.include(text, "diagram");
    assert.notInclude(text, "tracker.png");
    assert.include(text, "<script>alert(1)</script>");
    assert.deepStrictEqual(
      spans.flatMap(({ href }) => href ?? []),
      ["https://example.org", "mailto:me@example.org"]
    );
  });

  it("formats headings, nested lists, tasks, code, quotes and tables", () => {
    const blocks = readMarkdown(
      [
        "# Notes",
        "",
        "1. **Board**",
        "   - [x] Test `J1`",
        "",
        "> Check fuse",
        "",
        "| Item | Count |",
        "| --- | ---: |",
        "| Relay | 2 |",
      ].join("\n")
    );

    assert.isNotNull(blocks);
    assert.strictEqual(blocks[0]?.heading, 1);
    assert.deepStrictEqual(blocks[1]?.spans, [
      { text: "1. " },
      { text: "Board", bold: true },
    ]);
    assert.strictEqual(blocks[2]?.indent, 1);
    assert.deepStrictEqual(blocks[2]?.spans, [
      { text: "☑ " },
      { text: "Test " },
      { text: "J1", code: true },
    ]);
    assert.isTrue(blocks[3]?.quote);
    assert.deepStrictEqual(blocks[4]?.table, {
      columns: [
        { name: "Item", numeric: false },
        { name: "Count", numeric: true },
      ],
      rows: [["Relay", "2"]],
      total: 1,
    });
  });

  it("centers the line at the server offset after wrapping, newlines and surrogate pairs", () => {
    const lines = [
      { text: "one 🌒\n", y: 0, height: 21 },
      { text: "two ", y: 21, height: 21 },
      { text: "three", y: 42, height: 21 },
    ];

    assert.strictEqual(matchCenter(lines, 0), 10.5);
    assert.strictEqual(matchCenter(lines, "one 🌒\n".length), 31.5);
    assert.strictEqual(matchCenter(lines, "one 🌒\ntwo ".length), 52.5);
  });

  it.effect(
    "opens the matching PDF version and marks only its matching pages",
    () =>
      Effect.gen(function* test() {
        const server = yield* startServer(yield* temporaryFolder);
        const target = alias("manual");

        const part = {
          fileName: "manual.pdf",
          mediaType: "application/pdf",
          target,
        };

        const { id } = yield* put(server, {
          ...part,
          contents: pdf([
            pdfLine("cover"),
            pdfLine("relay"),
            pdfLine("relay output"),
          ]),
        });

        yield* put(server, {
          ...part,
          contents: pdf([pdfLine("replacement")]),
        });

        const hits = yield* eventually(
          server.api.system.search({ query: { q: "relay" } }),
          ([hit]) => hit?.matches.length === 2
        );

        const item = yield* server.api.items.get({ params: { id } });
        const places = foundPlaces([item], hits);
        const [selected] = places;

        assert.isDefined(selected);
        assert.strictEqual(selected.version.number, 1);
        assert.isNull(pageMatch(selected, places, 1));

        for (const page of [2, 3]) {
          const match = pageMatch(selected, places, page);
          assert.strictEqual(match?.page, page);
          assert.isOk(match?.box);
          const path = pictureOf(item, selected.version, page);
          assert.isNotNull(path);
          assert.strictEqual(path, pagePath(id, 1, page));
          const { status } = yield* request(server, "GET", path);
          assert.strictEqual(status, 200);
        }

        const newest = item.versions.find((version) => version.number === 2);
        assert.isDefined(newest);
        const otherPage = selected.match?.page === 2 ? 3 : 2;
        assert.isNull(
          pageMatch({ ...selected, version: newest }, places, otherPage)
        );
      }).pipe(Effect.provide(TestPlatform)),
    30_000
  );
});
