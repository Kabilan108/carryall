import { pictureOf } from "@carryall/client/view/files";
import { foundPlaces } from "@carryall/client/view/search";
import { pagePath } from "@carryall/contracts/routes";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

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
import {
  chunkAt,
  chunkLength,
  chunkLines,
  chunksOf,
  isZoomed,
  matchCenter,
  pageMatch,
  resized,
} from "../src/preview-layout.ts";
import { readMarkdown } from "../src/preview-markdown.ts";
import { audioPhase, follow, seekTo } from "../src/preview-playback.ts";

const pdfLine = (text: string) => [{ text, x: 100, y: 500 }];

const table = (columns: number, rows: number) =>
  [
    "| a ".repeat(columns),
    "| - ".repeat(columns),
    ...Array.from({ length: rows }, () => "| 1 ".repeat(columns)),
  ].join("|\n");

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

  it("splits long text into bounded pieces without losing or moving characters", () => {
    const texts = [
      "short\n",
      "\n".repeat(chunkLines * 3),
      "x".repeat(chunkLength * 3 + 1),
      `${"x".repeat(chunkLength)}\nnext`,
      `a${"🌒".repeat(chunkLength)}`,
      "some words ".repeat(chunkLength),
      `first\n${"y".repeat(chunkLength * 2)}\n\nlast`,
    ];

    for (const text of texts) {
      let end = 0;

      for (const { start, text: piece } of chunksOf(text)) {
        assert.include(["", "\n"], text.slice(end, start));
        assert.strictEqual(text.slice(start, start + piece.length), piece);
        assert.isAtMost(piece.length, chunkLength);
        assert.isAtMost(piece.split("\n").length, chunkLines);
        assert.notMatch(piece, /\p{Surrogate}/u);
        end = start + piece.length;
      }

      assert.include(["", "\n"], text.slice(end));
    }

    assert.deepStrictEqual(chunksOf(""), []);
    assert.lengthOf(chunksOf(`${"x".repeat(chunkLength)}\nnext`), 2);
  });

  it("finds the piece holding the start of a match in a long line", () => {
    const before = "é".repeat(chunkLength * 2 + 5);
    const chunks = chunksOf(`${before}needle${"z".repeat(chunkLength)}`);
    const chunk = chunks[chunkAt(chunks, before.length)];

    assert.isDefined(chunk);
    assert.isTrue(
      chunk.text.slice(before.length - chunk.start).startsWith("needle")
    );
    assert.strictEqual(chunkAt(chunks, 0), 0);
  });

  it("bounds long code and paragraphs and keeps the list marker with its text", () => {
    const code = "value = 1\n".repeat(5000).trimEnd();

    const blocks = readMarkdown(
      `\`\`\`\n${code}\n\`\`\`\n\n- ${"word ".repeat(2000)}**end**`
    );

    assert.isNotNull(blocks);

    for (const { spans } of blocks) {
      const { length } = spans.map(({ text }) => text).join("");
      assert.isBelow(length, chunkLength * 2);
    }

    const fenced = blocks.filter(({ spans }) => spans[0]?.code === true);

    assert.strictEqual(
      fenced.flatMap(({ spans }) => spans.map(({ text }) => text)).join("\n"),
      code
    );
    assert.isTrue(fenced[0]?.continues);
    assert.isFalse(fenced.at(-1)?.continues);

    const item = blocks[fenced.length];
    assert.strictEqual(item?.spans[0]?.text, "• ");
    assert.isTrue(item?.spans[1]?.text.startsWith("word "));
    assert.deepStrictEqual(blocks.at(-1)?.spans.at(-1), {
      bold: true,
      text: "end",
    });
  });

  it("starts a new piece after a dropped line break before styled text", () => {
    const blocks = readMarkdown(`${"a\n".repeat(chunkLines)}**end**`);

    assert.deepStrictEqual(blocks?.at(-1)?.spans, [
      { bold: true, text: "end" },
    ]);
  });

  it("limits Markdown tables and opens oversized ones as bounded text", () => {
    const shown = readMarkdown(table(2, 1500))?.[0]?.table;
    assert.isDefined(shown);
    assert.lengthOf(shown.rows, 1000);
    assert.strictEqual(shown.total, 1500);

    for (const text of [table(60, 900), table(101, 1)]) {
      const blocks = readMarkdown(text);
      assert.isNotNull(blocks);
      assert.isTrue(blocks.every((block) => block.table === undefined));
      assert.isTrue(blocks.every(({ spans }) => spans[0]?.code === true));
    }
  });

  it("treats a picture at its fitted size as unzoomed and ignores repeated or empty sizes", () => {
    assert.isFalse(isZoomed(1));
    assert.isFalse(isZoomed(1.01));
    assert.isTrue(isZoomed(1.02));

    const size = { width: 300, height: 200 };
    assert.strictEqual(resized(size, { ...size }), size);
    assert.strictEqual(resized(size, { width: 0, height: 200 }), size);
    assert.isNull(resized(null, { width: 300, height: 0 }));
    assert.deepStrictEqual(resized(size, { width: 200, height: 300 }), {
      width: 200,
      height: 300,
    });
  });

  it("reports a player status that changed before the listener was attached", () => {
    const player = { status: "loading", listeners: new Set<() => void>() };
    const reported: string[] = [];

    const stop = follow(
      player,
      ({ status }) => status,
      ({ listeners }, changed) => {
        player.status = "error";
        listeners.add(changed);

        return {
          remove: () => {
            listeners.delete(changed);
          },
        };
      },
      (status) => {
        reported.push(status);
      }
    );

    assert.deepStrictEqual(reported, ["error"]);
    player.status = "readyToPlay";

    for (const changed of player.listeners) {
      changed();
    }

    assert.deepStrictEqual(reported, ["error", "readyToPlay"]);
    stop();
    assert.strictEqual(player.listeners.size, 0);
  });

  it("keeps audio controls while seeking and recognizes an error it missed", () => {
    const start = {
      duration: 0,
      error: null,
      isLoaded: false,
      playbackState: "buffering",
      playing: false,
    };

    assert.strictEqual(audioPhase(start), "loading");
    assert.strictEqual(audioPhase({ ...start, duration: 12 }), "ready");
    assert.strictEqual(
      audioPhase({ ...start, isLoaded: true, playbackState: "ready" }),
      "ready"
    );
    assert.strictEqual(
      audioPhase({ ...start, duration: 12, playbackState: "idle" }),
      "failed"
    );
    assert.strictEqual(audioPhase({ ...start, error: "offline" }), "failed");
  });

  it.effect(
    "replays only after the seek finishes and pauses when it fails",
    () =>
      Effect.gen(function* test() {
        const calls: string[] = [];
        const context = yield* Effect.context();

        const player = {
          pause: () => {
            calls.push("pause");
          },
          play: () => {
            calls.push("play");
          },
          seekTo: (time: number) => {
            calls.push(`seek ${time}`);

            return Effect.runPromiseWith(context)(
              Effect.andThen(
                Effect.yieldNow,
                Effect.sync(() => {
                  calls.push("ready");
                })
              )
            );
          },
        };

        yield* seekTo(player, 0, true);
        assert.deepStrictEqual(calls, ["seek 0", "ready", "play"]);

        const failed = yield* Effect.exit(
          seekTo(
            { ...player, seekTo: () => Promise.reject(new Error("offline")) },
            5,
            true
          )
        );

        assert.isTrue(Exit.isFailure(failed));
        assert.deepStrictEqual(calls, ["seek 0", "ready", "play", "pause"]);
      })
  );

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
