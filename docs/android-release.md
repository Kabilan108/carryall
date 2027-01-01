# Android release builds

Run the builder from a worktree root on x86-64 Linux. Use the [Android development setup](android-dev.md) for dependencies. Stop `dev:android` in this checkout first. The builder takes the same lock and replaces `apps/mobile/android`. A separate `bun run dev` can keep serving the checkout's data.

## Preview

Build an APK with JavaScript inside it. The app runs without Metro. Replace the example origin with the loopback API address of your isolated server or the checkout's Tailscale address and port. For loopback, forward that port from the test emulator to the host separately.

```sh
direnv exec "$PWD" nix develop .#android -c bun apps/mobile/scripts/release.ts \
  --variant preview --origin http://127.0.0.1:9401 --code 1 --abi x86_64
```

Carryall Preview uses package `dev.kabilan.carryall.preview` and scheme `carryall-preview`. Its data stays separate from Carryall Dev and Carryall. Preview accepts HTTP or HTTPS on `127.0.0.1`, `localhost` or a Tailscale IPv4 address with an explicit port. Keep preview builds on development servers.

## Production

Use `--variant production` with the HTTPS origin of the intended service. Carryall uses package `dev.kabilan.carryall` and scheme `carryall`. Both variants require all four flags.

- `--origin` sets `EXPO_PUBLIC_CARRYALL_URL`. Supply only the scheme, host and optional port, with no trailing slash.
- `--code` sets `ANDROID_VERSION_CODE`. Choose a decimal integer from 1 through 2100000000 with no leading zero. Increase it for each published build. Android shows `0.1.<code>` as the version name.
- `--abi` selects the CPU architecture. Use `arm64-v8a` for the phone, `x86_64` for an Intel or AMD emulator, or `both` for one APK with both architectures.

Each run sets `APP_VARIANT`, runs a clean Expo prebuild and assembles the Gradle release with a fresh Metro cache. It checks the APK's package, version, debug flag, architectures and embedded origin. Use the path printed on success under `.data/release-*/`. Each run gets its own directory, even when only the origin changes.

## Signing and update metadata

**Every output is test only.** Expo's generated release uses a debug signature. The builder never installs or uploads an APK. Keep signing credentials out of the project shell.

Outside the project shell, sign the production APK with the same release key as the installed app. Verify the signing certificate and APK metadata before publishing. Name the signed file `carryall-<versionCode>.apk`, for example `carryall-42.apk`. Keep development, preview and debug-signed builds off the `carryall-app` alias.

When publishing a verified release, use `carry put --update carryall-app --keep carryall-42.apk` with the actual signed filename. The version's filename carries the Android version code. Carryall's own version number counts uploads and can differ. A `HEAD /carryall-app/latest` response gives the filename in `Content-Disposition` and the signed file's quoted SHA-256 in `ETag`. Read both from the same version. Check the downloaded bytes against that hash, then verify the package, code and signing certificate before opening the installer.
