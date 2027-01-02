# Android development

Carryall Dev belongs on an emulator. To try a feature on the user's own phone, build [Carryall Preview](android-release.md#preview-on-the-users-phone) instead. It runs without Metro and keeps its own data. Neither replaces the installed Carryall app.

Run these commands from a worktree root on x86-64 Linux. T3 installs the workspace dependencies when it creates a worktree. For a manual checkout, run `direnv allow && direnv exec . bun install --frozen-lockfile` first.

## Emulator

Start a separate emulator with its own storage for each worktree. Find its serial with `adb devices`, then select it explicitly.

```sh
direnv exec . bun run dev:android --emulator emulator-5554
```

Leave the terminal open. Install the printed APK on that emulator if the build changed. Open the printed `carryall-dev://` link on the same emulator. The launcher never installs the app or opens a device screen.

The default emulator build targets `x86_64`. Use `--abi arm64-v8a` for an ARM emulator. Only the selected emulator gets `adb reverse` rules for Metro and the loopback API. The server sees an ordinary loopback caller. The launcher refuses to take over an existing reverse rule or an emulator another worktree is using.

## Development phone on Tailscale

Use this only with a phone set aside for development. Connect it and the development host to the tailnet. Run **Dev Android** in T3 or use the command below.

```sh
direnv exec . bun run dev:android
```

This builds for `arm64-v8a`. Install Carryall Dev if needed and open the printed link. The app uses the same Tailscale address and caller checks as the checkout's web page. Metro listens on loopback and the launcher forwards connections only from the host's Tailscale address. Phone mode stops if that address is unavailable.

## Running two checkouts

Use a different Android Virtual Device (AVD) for each checkout. On the T3 host, create a fresh Pixel 9 with the installed Android 17 system image. Pick a new name each time.

```sh
direnv exec . avdmanager create avd --name carryall-second \
  --package 'system-images;android-37.0;google_apis;x86_64' --device pixel_9
```

For the same hardware profile as the T3 Pixel, set `hw.cpu.ncore=4`, `hw.ramSize=3072`, `hw.gpu.enabled=yes` and `hw.gpu.mode=swiftshader` in `~/.android/avd/carryall-second.avd/config.ini` before booting. Open the new Pixel in T3's Device panel and use its serial in the second checkout. The two devices have separate app storage, so a pending upload on one cannot show up in the other's queue.

Each checkout uses its own `.data/server` and reserves a page port in 8400 through 8799, a Metro port in 8800 through 9199 and a loopback API port in 9200 through 9599. The launcher reuses a running `bun run dev` or starts it with sample files. Metro supplies `EXPO_PUBLIC_CARRYALL_URL` to JavaScript. Never point a development build at the installed Carryall service.

Run the same command again to print the active APK path and addresses. The launcher records them in `.data/android.json` after Metro answers for this checkout. Compare the URLs and upload a file in one checkout. It should appear only on that checkout's page.

Each checkout tries the same ports when it restarts. If another process has taken the API port, Carryall will keep pending uploads on hold to avoid sending them to a different server. Free the original port and restart the checkout before retrying.

Press Ctrl+C to stop Metro and remove the reverse rules the launcher added. A server you started separately stays up. If the process died before cleanup, inspect `adb -s emulator-5554 reverse --list` and remove only the stale rule with `adb -s emulator-5554 reverse --remove tcp:PORT`.

## When the APK changes

JavaScript and TypeScript edits use Metro's Fast Refresh. Restart the launcher after changing native code, native dependencies or app configuration. The Android Nix shell supplies the SDK and JDK. Worktrees share a debug APK under `$XDG_CACHE_HOME/carryall/android` or `~/.cache/carryall/android` when the Expo native fingerprint, build script, toolchain and CPU architecture match. Concurrent requests for the same build wait for one completed APK.

A cache miss runs a clean Expo prebuild and Gradle's `:app:assembleDebug` with `APP_VARIANT=development`. Put native changes in `apps/mobile/modules` or the Expo configuration. Prebuild replaces `apps/mobile/android`. Carryall Dev uses package `dev.kabilan.carryall.dev`. Keep these APKs off the live `carryall-app` alias.

## Checking transfers

Run `direnv exec . bun run check` for the workspace checks, including mobile client tests against temporary servers. Run the native tests separately. Set `ANDROID_SERIAL` to the emulator from this checkout. Passing Gradle's `--serial` as well fails on the current Android Gradle plugin.

```sh
direnv exec . nix develop .#android -c bash -e -c '
  export ANDROID_SERIAL=emulator-5556 APP_VARIANT=development NODE_ENV=development
  cd apps/mobile
  if [ ! -x android/gradlew ]; then bun run prebuild; fi
  cd android
  ./gradlew :transfers:testDebugUnitTest :transfers:connectedDebugAndroidTest \
    :downloads:testDebugUnitTest :downloads:connectedDebugAndroidTest
'
```

Confirm the Gradle log names only the selected emulator. Use a synthetic file for the end-to-end check. Share it from Files, confirm that the server has no item until you tap Upload, then compare the downloaded file with the original. Repeat with the screen locked and with Carryall swiped out of Recents. On an emulator with the lock set to None, choose Swipe in Android's screen lock settings to test locking without a PIN. After an explicit force-stop, reopen Carryall to resume.

For downloads, upload two versions of a text file under the same alias. Put a unique word in the first version only. Search for that word on Android, open the result, and save it through the document picker. Compare the saved file with the first version. Cancel another save and make sure a third attempt still opens the picker. Delete only the newer version and check that the alias still serves the original.
