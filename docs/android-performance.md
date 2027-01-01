# Android performance checks

Use a fresh worktree and a disposable emulator with its own storage. Follow [Android development](android-dev.md) for setup. Run the generator before starting either dev launcher. Replace the example serial everywhere with this emulator's serial.

```sh
direnv exec "$PWD" bun apps/server/dev/android-fixtures.ts
direnv exec "$PWD" bun run dev:android --emulator emulator-5554
```

The generator takes the checkout's server lock and refuses an existing `.data/server`. It uses the upload service locally and publishes the finished directory in one rename. It never connects to a server. For another fresh run, use a new disposable worktree or move your own fixture directory aside after stopping both launchers.

Expect 1,000 separately named items, 12 minutes apart going back over eight days, with every fifth item kept. The grid cycles through development photos, screenshots, PDFs, tables, Markdown, audio and video. The same bytes recur under different names, so this exercises list virtualization and cache reuse. A gallery of unique photos would put more pressure on the image cache. Dates shift with the run and device time zone. Wait for the checkout's thumbnail jobs to finish before comparing builds.

Install only the printed Carryall Dev APK. In T3, use `device_list` and `device_open` with the matching host and device IDs. Use the returned bound `agent-device` command for app opens, the printed development link, gestures and any recording. Open the app before taking a snapshot or sending input. A human can do the same steps in the Device panel. Verify the loopback API matches this checkout's `.data/running.json` server port and the newest tile is `0000-PXL_142210.jpg`. Stop if either differs. Never use the installed service or a release APK.

## Capture a scroll

Keep the launcher running. In a second shell with adb on PATH, set the serial and run these commands separately around the gesture.

```sh
serial=emulator-5554
perf=apps/mobile/scripts/performance.ts
direnv exec "$PWD" bun "$perf" reset --emulator "$serial"
```

Start at the top of Recent with the drawer closed. After reset, swipe up along the center line from 80% to 20% of screen height over 400 ms, three times one second apart. Capture as soon as the last fling settles. Return to the top before each repeat. Keep first and warm passes separate.

```sh
direnv exec "$PWD" bun "$perf" capture --emulator "$serial"
```

Both commands check this checkout's launcher processes, loopback port and emulator serial. They run only package-specific `dumpsys` diagnostics for `dev.kabilan.carryall.dev`. Reset clears graphics counters. Each command prints a fresh directory under `.data` with session metadata and raw `gfxinfo.txt`. Capture adds `meminfo.txt` and `summary.json`. Check the app PID in both graphics dumps and discard the pair if the app restarted. The PID in `session.json` belongs to the host launcher and `at` is host Unix time in milliseconds.

Recompute a capture offline with its printed directory.

```sh
direnv exec "$PWD" bun "$perf" analyze .data/capture-REPLACE-ME
```

- `frames.count` counts rows across complete `PROFILEDATA` blocks where Flags is zero and both timestamps are positive, increasing and below the signed 64-bit maximum. Other rows in those blocks count as `skipped`. Durations are (FrameCompleted minus IntendedVsync) in nanoseconds divided by 1,000,000. For p50, p95 and p99, sort milliseconds ascending and take one-based rank `ceil(count × p / 100)`. Empty samples give null percentiles. Android retains only recent rows per window.
- `android.percent` is 100 times Android's non-legacy Janky frames divided by Total frames rendered since reset. These counters can cover more frames than the retained rows. Missing values, a zero denominator or jank above total give null.
- Each capture samples process memory once. `pssKiB` is TOTAL PSS, which divides shared pages among processes. `rssKiB` is TOTAL RSS, which counts shared pages in full. Both use KiB. Missing fields are null. Keep overlapping snapshots separate.

## Other drills

Record the commit, emulator image, screen size and refresh rate, APK, cache state, trial count and raw paths for each run. Report individual manual timings in milliseconds with the timing method. Leave unavailable measurements blank. Development builds include Metro overhead.

- For startup, have Metro ready and time from opening the development link to the first populated Recent grid. Label a trial cold only if the app process was absent beforehand. Measure warm returns from Recents separately.
- For preview latency, time from tapping `0000-PXL_142210.jpg` to the larger image appearing in the drawer. Dismiss and repeat. For either manual timing use a stopwatch or subtract the two visible event timestamps in a separate recording. Keep recording off during scroll captures.
- Measure transfer memory last. Copy the printed `.data/server/carryall-512MiB.bin` into the disposable emulator's Downloads using file sync to the same serial. Use a fresh filename. The sparse source reads as 512 MiB of zeros. Allow space for the full file and staging copies. Capture idle memory, share the file from Files to Carryall Dev, tap Upload, capture during visible progress, then again after completion. Record progress at each sample. If it finishes too soon, mark the in-flight sample missing. These snapshots cannot establish peak memory or network throughput. Compare the uploaded version's SHA-256 with `sha256sum .data/server/carryall-512MiB.bin`.

Stop the launcher with Ctrl+C. Keep the raw directories with your notes and remove only the disposable fixtures and emulator files you created.
