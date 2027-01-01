import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { temporaryFolder, TestPlatform } from "../../server/test/harness.ts";
import { devPid, session, summarize } from "../scripts/performance.ts";

describe("Android performance diagnostics", () => {
  it("separates Android counters from recent window frames and keeps nanosecond precision", () => {
    const graphics = `Total frames rendered: 100
Janky frames (legacy): 16 (16%)
Janky frames: 7 (7.00%)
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
        android: { janky: 7, total: 100, percent: 7 },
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
      android: { total: 0, janky: 0, percent: null },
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

  it("accepts a single Carryall Dev process in either diagnostic", () => {
    const graphics =
      "** Graphics info for pid 321 [dev.kabilan.carryall.dev] **";

    const memory = "** MEMINFO in pid 321 [dev.kabilan.carryall.dev] **";
    assert.strictEqual(devPid(graphics), "321");
    assert.strictEqual(devPid(memory), "321");
    assert.isUndefined(
      devPid("** MEMINFO in pid 321 [dev.kabilan.carryall] **")
    );
    assert.isUndefined(devPid(`${graphics}\n${graphics}`));
    assert.isUndefined(devPid("No process found"));
  });

  it.effect(
    "requires a matching emulator and checkout loopback port before invoking adb",
    () =>
      Effect.gen(function* test() {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* temporaryFolder;
        const serial = "emulator-5554";
        const { pid } = process;

        yield* fs.writeFileString(
          `${directory}/running.json`,
          JSON.stringify({ pid, serverPort: 43_211 })
        );

        const save = (api: string) =>
          fs.writeFileString(
            `${directory}/android.json`,
            JSON.stringify({ pid, serial, api })
          );

        for (const api of ["https://example.org", "http://127.0.0.1:43212"]) {
          yield* save(api);
          assert.isTrue(yield* Effect.isFailure(session(directory, serial)));
        }

        yield* save("http://127.0.0.1:43211");
        assert.isTrue(
          yield* Effect.isFailure(session(directory, "emulator-5556"))
        );
        assert.strictEqual((yield* session(directory, serial)).serial, serial);
      }).pipe(Effect.provide(TestPlatform))
  );
});
