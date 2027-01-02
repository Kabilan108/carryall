import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { CannotStart, tryLock } from "../../server/dev/main.ts";
import { temporaryFolder, TestPlatform } from "../../server/test/harness.ts";
import { analyze, session, summarize } from "../scripts/performance.ts";

const recent = (count: number) =>
  summarize(
    `---PROFILEDATA---
Flags,IntendedVsync,FrameCompleted,
${Array.from({ length: count }, (_, i) => `0,1,${1 + (i + 1) * 1_000_000},`).join("\n")}
---PROFILEDATA---`,
    ""
  ).frames;

describe("Android performance diagnostics", () => {
  it("separates Android counters from recent window frames and keeps nanosecond precision", () => {
    const graphics = `Total frames rendered: 100
Janky frames (legacy): 16 (16%)
Janky frames: 7 (7.00%)
50th percentile: 8ms
90th percentile: 12ms
95th percentile: 23 ms
99th percentile: 42ms
99th gpu percentile: 11ms
---PROFILEDATA---
Flags,IntendedVsync,Vsync,FrameCompleted,
0,10000000000000001,0,10000000020000002,
0,200,0,1000200,
---PROFILEDATA---
---PROFILEDATA---
FrameCompleted,Flags,IntendedVsync,
6000100,0,100,
11000100,0,100,
---PROFILEDATA---`;

    assert.deepStrictEqual(
      summarize(
        graphics.replaceAll("\n", "\r\n"),
        " TOTAL PSS:    1024   TOTAL RSS: 2048  TOTAL SWAP PSS: 23"
      ),
      {
        frames: {
          count: 4,
          skipped: 0,
          p50Ms: 6,
          p95Ms: 20.000001,
          p99Ms: 20.000001,
        },
        android: {
          janky: 7,
          total: 100,
          percent: 7,
          p50Ms: 8,
          p90Ms: 12,
          p95Ms: 23,
          p99Ms: 42,
        },
        memory: { pssKiB: 1024, rssKiB: 2048 },
      }
    );
  });

  it("excludes flagged, malformed, pending and backwards frames", () => {
    const graphics = `Total frames rendered: 0
Janky frames: 0
---PROFILEDATA---
Flags,IntendedVsync,FrameCompleted,
1,2,3,
0,0,3,
0,,3,
0,5,4,
0,5,5,
0,5,9223372036854775807,
0,5,NaN,
0,5,
---PROFILEDATA---
---PROFILEDATA---
Flags,Vsync,FrameCompleted,
0,5,6,
---PROFILEDATA---`;

    assert.deepStrictEqual(summarize(graphics, "TOTAL PSS: 123"), {
      frames: { count: 0, skipped: 9, p50Ms: null, p95Ms: null, p99Ms: null },
      android: {
        total: 0,
        janky: 0,
        percent: null,
        p50Ms: null,
        p90Ms: null,
        p95Ms: null,
        p99Ms: null,
      },
      memory: { pssKiB: 123, rssKiB: null },
    });
    assert.deepStrictEqual(summarize("", "TOTAL PSS: 10foo").memory, {
      pssKiB: null,
      rssKiB: null,
    });
    assert.isNull(
      summarize("Total frames rendered: 2\nJanky frames: 3", "").android.percent
    );
  });

  it("uses nearest rank on both sides of the small-sample cutoffs", () => {
    assert.strictEqual(recent(19).p95Ms, 19);
    assert.strictEqual(recent(20).p95Ms, 19);
    assert.strictEqual(recent(99).p99Ms, 99);
    assert.strictEqual(recent(100).p99Ms, 99);
  });

  it.effect(
    "replays only a complete pair of dumps from one Carryall Dev process",
    () =>
      Effect.gen(function* test() {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* temporaryFolder;

        const graphics = `** Graphics info for pid 321 [dev.kabilan.carryall.dev] **
---PROFILEDATA---
Flags,IntendedVsync,FrameCompleted,
0,1,1000001,
---PROFILEDATA---`;

        const memory =
          "** MEMINFO in pid 321 [dev.kabilan.carryall.dev] **\nTOTAL PSS: 2048";

        const replay = Effect.fnUntraced(function* replay(
          gfx: string,
          mem: string,
          preview?: boolean
        ) {
          yield* fs.writeFileString(`${directory}/gfxinfo.txt`, gfx);
          yield* fs.writeFileString(`${directory}/meminfo.txt`, mem);

          return yield* analyze(directory, preview);
        });

        assert.strictEqual(
          yield* replay(graphics, memory),
          JSON.stringify(
            { appPid: "321", ...summarize(graphics, memory) },
            null,
            2
          )
        );

        const previewGfx = graphics.replace("carryall.dev", "carryall.preview");
        const previewMem = memory.replace("carryall.dev", "carryall.preview");
        assert.strictEqual(
          yield* replay(previewGfx, previewMem, true),
          yield* replay(graphics, memory)
        );
        assert.instanceOf(
          yield* Effect.flip(replay(previewGfx, memory, true)),
          CannotStart
        );

        for (const [gfx, mem] of [
          [previewGfx, previewMem],
          [graphics, memory.replace("321", "456")],
          [graphics, memory.replace("carryall.dev", "carryall")],
          [graphics.replace("carryall.dev", "carryall"), memory],
          [graphics, `${memory}\n${memory}`],
          [`${graphics}\n${graphics}`, memory],
          [`${graphics}\n---PROFILEDATA---`, memory],
          [memory, graphics],
          [graphics, "No process found"],
        ] as const) {
          assert.instanceOf(yield* Effect.flip(replay(gfx, mem)), CannotStart);
        }
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect(
    "requires this checkout's emulator, port, live launchers and held locks before invoking adb",
    () =>
      Effect.gen(function* test() {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* temporaryFolder;
        const serial = "emulator-5554";
        const api = "http://127.0.0.1:43211";
        const { pid } = process;
        const check = session(directory, serial);

        const save = (state: {
          api: string;
          pid: number;
          serial: string | null;
        }) =>
          fs.writeFileString(
            `${directory}/android.json`,
            JSON.stringify(state)
          );

        assert.instanceOf(yield* Effect.flip(check), CannotStart);

        yield* fs.writeFileString(
          `${directory}/running.json`,
          JSON.stringify({ pid, serverPort: 43_211 })
        );
        yield* save({ pid, serial, api });
        yield* fs.writeFileString(`${directory}/server.lock`, "");
        assert.isTrue(yield* tryLock(`${directory}/android.lock`));
        assert.instanceOf(yield* Effect.flip(check), CannotStart);
        assert.isTrue(yield* tryLock(`${directory}/server.lock`));
        assert.strictEqual((yield* check).serial, serial);

        const alias = `${yield* temporaryFolder}/alias`;
        yield* fs.symlink(directory, alias);
        assert.instanceOf(
          yield* Effect.flip(session(alias, serial)),
          CannotStart
        );

        for (const state of [
          { api: "https://example.org", pid, serial },
          { api: "http://127.0.0.1:43212", pid, serial },
          { api, pid, serial: "emulator-5556" },
          { api, pid, serial: null },
          { api, pid: 0, serial },
          { api, pid: 2_147_483_647, serial },
        ]) {
          yield* save(state);
          assert.instanceOf(yield* Effect.flip(check), CannotStart);
        }
      }).pipe(Effect.provide(TestPlatform))
  );
});
