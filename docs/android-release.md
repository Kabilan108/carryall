# Android release builds

Run the builder from a worktree root on x86-64 Linux. Use the [Android development setup](android-dev.md) for dependencies. Stop `dev:android` in this checkout first. The builder takes the same lock and replaces `apps/mobile/android`. A separate `bun run dev` can keep serving the checkout's data.

## Preview

Build an APK that runs without Metro. Replace the example origin with the loopback API address of your isolated server or the checkout's Tailscale address and port. For loopback, forward that port from the test emulator to the host separately.

```sh
direnv exec "$PWD" nix develop .#android -c bun --no-env-file apps/mobile/scripts/release.ts \
  --variant preview --origin http://127.0.0.1:9401 --code 1 --abi x86_64
```

Carryall Preview uses package `dev.kabilan.carryall.preview` and scheme `carryall-preview`. Its data stays separate from Carryall Dev and Carryall. Preview accepts HTTP or HTTPS on `127.0.0.1`, `localhost` or a Tailscale IPv4 address with an explicit non-default port. Use only isolated development servers for preview.

## Production

Carryall uses package `dev.kabilan.carryall` and scheme `carryall`. The example uses a reserved test hostname. For a real release, replace it with the service's HTTPS origin and choose the next version code. Keep synthetic builds off the release alias.

```sh
direnv exec "$PWD" nix develop .#android -c bun --no-env-file apps/mobile/scripts/release.ts \
  --variant production --origin https://carryall.example.test --code 42 --abi both
```

Both commands require all four flags.

- `--variant` sets `APP_VARIANT` to `preview` or `production`.
- `--origin` sets `EXPO_PUBLIC_CARRYALL_URL`. Use a lowercase host, decimal IPv4 octets and no trailing slash. Omit the default port. Production rejects loopback.
- `--code` sets `ANDROID_VERSION_CODE`. Choose a decimal integer from 1 through 2100000000 with no leading zero. Increase it for each published build. Android shows `0.1.<code>` as the version name.
- `--abi` selects the CPU architecture. Use `arm64-v8a` for the phone, `x86_64` for an Intel or AMD emulator, or `both` for one APK with both architectures.

Each run starts a clean Expo prebuild and assembles the Gradle release with its own Metro cache. It checks the package, label, version, debug flag, architectures, cleartext policy and URL scheme in the APK. It also checks the full origin in the embedded Hermes string table. Use the path printed on success under `.data/release-*/`. Each run gets its own directory, even when only the origin changes.

## Signing outside the project shell

**Every build output is test only.** Expo's generated release uses a debug signature. The builder never installs or uploads an APK.

Leave the checkout and project shell before signing. Use a trusted shell with Android SDK Build Tools on `PATH`. Set `INPUT_APK` to the absolute path of the verified production build for the real service. Set `RELEASE_KEYSTORE` and `RELEASE_ALIAS` to the keystore path and key alias for the installed app. Let `apksigner` prompt for passwords. Keep credentials out of the project, commands and logs.

The following example assumes production code 42. Check the input's alignment, write the signed APK to a separate file, then verify it. Stop on any failure. Never realign or edit the output after signing.

```sh
set -e
signed=carryall-42.apk
test ! -e "$signed"
zipalign -c -P 16 4 "$INPUT_APK"
apksigner sign --ks "$RELEASE_KEYSTORE" --ks-key-alias "$RELEASE_ALIAS" \
  --out "$signed" "$INPUT_APK"
zipalign -c -P 16 4 "$signed"
apksigner verify --print-certs "$signed"
aapt dump badging "$signed"
```

Compare the certificate SHA-256 with the trusted release fingerprint. Confirm package `dev.kabilan.carryall`, version code `42`, version name `0.1.42` and the requested architectures. Keep development, preview and debug-signed builds off the `carryall-app` alias.

## Update metadata

Name the signed file `carryall-<versionCode>.apk` with no leading zero. When publishing a verified release, use `carry put --update carryall-app --keep carryall-42.apk` with the actual signed filename.

The version's filename carries the Android version code. Carryall's own version number counts uploads and can differ. A `HEAD /carryall-app/latest` response gives the filename in `Content-Disposition` and the signed file's quoted SHA-256 in `ETag`. Read both from the same response. Check the downloaded bytes against that hash, then verify the package, code and signing certificate before opening the installer.
