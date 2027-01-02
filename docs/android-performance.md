# Android performance checks

Use a fresh worktree and a disposable emulator with its own storage. Follow [Android development](android-dev.md) for setup. Run the generator before starting either dev launcher. Replace the example serial everywhere with this emulator's serial.

```sh
direnv exec "$PWD" bun apps/server/dev/android-fixtures.ts
direnv exec "$PWD" bun run dev:android --emulator emulator-5554
```

The generator takes the checkout's server lock and refuses an existing `.data/server`. It uses the upload service locally and publishes the finished directory in one rename. It never connects to a server. For another fresh run, use a new disposable worktree or move your own fixture directory aside after stopping both launchers.

Expect 1,000 separately named items, 12 minutes apart going back over eight days, with every fifth item kept. The grid cycles through development photos, screenshots, PDFs, tables, Markdown, audio and video. The server stores repeated bytes once and generates each thumbnail once per hash. The client sees distinct URLs for each item. Thumbnail paths contain the item ID, and full images and text snippets use paths that include the numbered filename. Repeated contents therefore still exercise separate client cache entries. Dates shift with the run and device time zone. Wait for the checkout's thumbnail jobs to finish before comparing builds.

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

Both commands check this checkout's launcher processes and locks, loopback port and emulator serial. They run only package-specific `dumpsys` diagnostics for `dev.kabilan.carryall.dev`. Reset clears graphics counters. Each command publishes a directory under `.data` only on success. Both save `session.json` and raw `gfxinfo.txt`. Capture adds `meminfo.txt` and `summary.json`. Compare `appPid` in the two session files and discard the pair if it changed. The separate `pid` belongs to the host launcher and `at` is host Unix time in milliseconds.

Recompute a capture offline with its printed directory. The two dumps must identify the same Carryall Dev process. An unclosed frame block invalidates the capture.

```sh
direnv exec "$PWD" bun "$perf" analyze .data/capture-REPLACE-ME
```

## Standalone preview

Use the same fixtures and gestures with Carryall Preview connected to an isolated server. Check the APK's embedded origin and the first tile before starting. The preview runs without Metro, so the development launcher cannot identify its device. Select the test device explicitly and keep a separate directory for every run.

Set `serial` to the test device shown in T3. With the grid at the top, run the first block, perform the three swipes, then run the second block.

```sh
trial=$(mktemp -d)
app=dev.kabilan.carryall.preview
direnv exec "$PWD" adb -s "$serial" shell dumpsys gfxinfo "$app" reset > "$trial/reset.txt"
```

```sh
direnv exec "$PWD" adb -s "$serial" shell dumpsys gfxinfo "$app" framestats > "$trial/gfxinfo.txt"
direnv exec "$PWD" adb -s "$serial" shell dumpsys meminfo "$app" > "$trial/meminfo.txt"
direnv exec "$PWD" bun apps/mobile/scripts/performance.ts analyze "$trial" --preview
```

Check that the reset and capture process IDs match. The offline analyzer refuses mixed packages, mixed processes and production dumps. Record the device, Android version, renderer, display rate and APK hash alongside the raw data. On an emulator with a saved snapshot, compare its clock with the server before interpreting dates or expiry.

## Reading the results

For comparisons, repeat the reset, gesture and capture at least three times per build under the same conditions. Alternate builds and report the number of valid trials, median and minimum to maximum for each metric. Keep each trial's raw paths, frame count and any reason for excluding it. A single run describes only that observation.

- For the full drill, use Android's `android.p50Ms`, `p90Ms`, `p95Ms` and `p99Ms` in milliseconds since reset. Missing fields give null. `android.percent` is 100 times Android's non-legacy Janky frames divided by Total frames rendered since reset. Missing counts, a zero denominator or jank above total give null.
- For recent frames, Android retains about 120 rows per window. Three swipes can overwrite the first part of the drill. `frames.count` counts rows across complete `PROFILEDATA` blocks where Flags is zero and both timestamps are positive, increasing and below the signed 64-bit maximum. Other rows in those blocks count as `skipped`. Durations are (FrameCompleted minus IntendedVsync) in nanoseconds divided by 1,000,000. For p50, p95 and p99, sort milliseconds ascending and take one-based rank `ceil(count × p / 100)`. Empty samples give null percentiles. Below 20 samples p95 selects the maximum. Below 100 samples p99 selects the maximum. At 100 samples p99 selects rank 99.
- Each capture samples process memory once. `pssKiB` is TOTAL PSS, which divides shared pages among processes. `rssKiB` is TOTAL RSS, which counts shared pages in full. Both use KiB. Missing fields are null. Keep overlapping snapshots separate.

## Other drills

Record the commit, emulator image, screen size and refresh rate, APK, cache state, trial count and raw paths for each run. Report individual manual timings in milliseconds with the timing method. Leave unavailable measurements blank. Development builds include Metro overhead.

- For startup, have Metro ready and time from opening the development link to the first populated Recent grid. Label a trial cold only if the app process was absent beforehand. Measure warm returns from Recents separately.
- For preview latency, time from tapping `0000-PXL_142210.jpg` to the larger image appearing in the drawer. Dismiss and repeat. For either manual timing use a stopwatch or subtract the two visible event timestamps in a separate recording. Keep recording off during scroll captures.
- Measure transfer memory last. Copy the printed `.data/server/carryall-512MiB.bin` into the disposable emulator's Downloads using file sync to the same serial. Use a fresh filename. The sparse source reads as 512 MiB of zeros. Allow space for the full file and staging copies. Capture idle memory, share the file from Files to Carryall Dev, tap Upload, capture during visible progress, then again after completion. Record progress at each sample. If it finishes too soon, mark the in-flight sample missing. These snapshots cannot establish peak memory or network throughput. Compare the uploaded version's SHA-256 with `sha256sum .data/server/carryall-512MiB.bin`.

Stop the launcher with Ctrl+C. Keep the raw directories with your notes and remove only the disposable fixtures and emulator files you created.
