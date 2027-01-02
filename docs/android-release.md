# Android release builds

## Which app to build

| App | Package | Where it runs | When |
| --- | --- | --- | --- |
| Carryall Dev | `dev.kabilan.carryall.dev` | Emulator | Everyday work and automated checks. See [Android development](android-dev.md). |
| Carryall Preview | `dev.kabilan.carryall.preview` | The user's own phone, or an emulator | The default for trying a feature on the phone |
| Carryall | `dev.kabilan.carryall` | The user's own phone | Only when the user explicitly asks for a production release |

Android keeps the three apps and their data separate, so installing Preview leaves Carryall alone. A request to test, try or install a feature means Preview. Ask before treating anything less explicit as a production request.

## Running the builder

Run the builder from a worktree root on x86-64 Linux. Use the [Android development setup](android-dev.md) for dependencies. Stop `dev:android` in this checkout first. The builder takes the same lock and replaces `apps/mobile/android`. A separate `bun run dev` can keep serving the checkout's data.

## Preview

Build an APK that runs without Metro. Replace the example origin with the loopback API address of your isolated server or the checkout's Tailscale address and port. For loopback, forward that port from the test emulator to the host separately.

```sh
direnv exec "$PWD" nix develop .#android -c bun --no-env-file apps/mobile/scripts/release.ts \
  --variant preview --origin http://127.0.0.1:9401 --code 1 --abi x86_64
```

Carryall Preview uses scheme `carryall-preview`. Preview accepts HTTP or HTTPS on `127.0.0.1`, `localhost` or a Tailscale IPv4 address with an explicit non-default port. Use only isolated development servers for preview. The builder can't tell a development server from the live one by its address, so check that the origin is the one `bun run dev` printed.

## Preview on the user's phone

Every branch updates the same installed Preview. Its files and transfer queue belong to that installation. Dev and Preview also refuse to open the live Carryall package through View, regardless of its filename. Android can still install an APK opened through another app.

1. For an existing Preview, check the last handoff or the installed app for its origin and version code. Choose a higher code.
2. For the first install, use the isolated server printed by `bun run dev`. For later builds, reuse that origin and keep its server running with the same `.data`. Don't use `--fresh` or remove that worktree while Preview depends on it. Queued uploads only go to the server they were made for.
3. If the origin has to change, ask the user to finish or cancel Preview's queued uploads first.

Build with `--abi arm64-v8a` and the server's Tailscale address. Check the APK before handing it over.

- **Label.** `aapt dump badging` shows `Carryall Preview`.
- **Package.** The same output shows `dev.kabilan.carryall.preview` and the new version code.
- **Certificate.** `apksigner verify --print-certs` shows the trusted signing certificate SHA-256. It must match the installed Preview when updating. If it differs, stop and ask. Uninstalling Preview to get past it deletes its data and queue.
- **Origin.** The builder's success output shows the development server's address.

Copy the APK to `carryall-preview-<code>.apk` and send it as an ordinary file with the installed `carry`:

```sh
carry put carryall-preview-7.apk
```

Give the user the link. This only transfers a file, so leave out `--update` and `--as`. Android's installer should say Carryall Preview. If it says Carryall, cancel.

If you install over ADB instead, select the phone by serial and install only this APK. Never install, uninstall, force-stop or clear data for `dev.kabilan.carryall` during feature testing.

## Update drills

To test the in-app update, publish to the `carryall-app` alias on a separate, disposable development server. Never run the drill on the user's phone preview server. Use a Preview build with that server's origin on an emulator, then publish a second Preview build with a higher code. The updater needs the name `carryall-<code>.apk`, without `preview`.

```sh
CARRYALL_URL=http://127.0.0.1:9401 bun apps/cli/src/main.ts put \
  --update carryall-app --keep carryall-8.apk
```

Set `CARRYALL_URL` on the command itself. A value inherited from the shell may be the live service, and this command would publish there.

## Production

Build this only after the user explicitly asks for a production release. Pass `--confirm-live` to acknowledge that the APK can replace the live app. The builder stops before it touches the checkout if the flag is missing here, or present on a preview build.

Carryall uses scheme `carryall`. The example uses a reserved test hostname. For a real release, replace it with the service's HTTPS origin and choose the next version code. Keep synthetic builds off the release alias.

```sh
direnv exec "$PWD" nix develop .#android -c bun --no-env-file apps/mobile/scripts/release.ts \
  --variant production --confirm-live --origin https://carryall.example.test --code 42 --abi both
```

Both commands require these four flags.

- `--variant` sets `APP_VARIANT` to `preview` or `production`.
- `--origin` sets `EXPO_PUBLIC_CARRYALL_URL`. Use a lowercase host, decimal IPv4 octets and no trailing slash. Omit the default port. Production rejects loopback.
- `--code` sets `ANDROID_VERSION_CODE`. Choose a decimal integer from 1 through 2100000000 with no leading zero. Increase it for each published build. Android shows the mobile package version (`0.2.0`) independently of the build code.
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

Compare the certificate SHA-256 with the trusted release fingerprint. Confirm package `dev.kabilan.carryall`, version code `42`, version name `0.2.0` and the requested architectures. Keep development, preview and debug-signed builds off the live `carryall-app` alias.

## Update metadata

Name the signed file `carryall-<versionCode>.apk` with no leading zero. When publishing a verified production release, use `carry put --update carryall-app --keep carryall-42.apk` with the actual signed filename.

The version's filename carries the Android version code. Carryall's own version number counts uploads and can differ. A `HEAD /carryall-app/latest` response gives the filename in `Content-Disposition` and the signed file's quoted SHA-256 in `ETag`. Read both from the same response. Check the downloaded bytes against that hash, then verify the package, code and signing certificate before opening the installer.
