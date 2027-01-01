import { Config, Console, Effect, FileSystem, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { CannotStart, folder, runDev, tryLock } from "../../server/dev/main.ts";
import { appConfig, Release } from "../app.config.ts";
import { mobile, run } from "./dev-apk.ts";
import type { Abi } from "./dev-apk.ts";

export const lockAndroid = Effect.fnUntraced(function* lockAndroid(
  directory: string
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(directory, { recursive: true });

  if (!(yield* tryLock(`${directory}/android.lock`))) {
    return yield* new CannotStart({
      message:
        "Stop dev:android or wait for the other Android build in this checkout.",
    });
  }

  return yield* Effect.void;
});

export const matchesApk = (
  badging: string,
  build: typeof Release.Type,
  architectures: readonly Abi[]
) => {
  const config = appConfig(build);
  const expected = `package: name='${config.android?.package}' versionCode='${build.ANDROID_VERSION_CODE}' versionName='${config.version}'`;

  const native = /^native-code: (?<abis>.+)$/mu
    .exec(badging)
    ?.groups?.abis?.trim()
    .split(/\s+/u);

  return (
    badging.startsWith(expected) &&
    !badging.includes("application-debuggable") &&
    native?.length === architectures.length &&
    architectures.every((abi) => native.includes(`'${abi}'`))
  );
};

const verify = Effect.fnUntraced(function* verify(
  apk: string,
  build: typeof Release.Type,
  architectures: readonly Abi[]
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const sdk = yield* Config.NonEmptyString("ANDROID_HOME");

  const badging = yield* spawner.string(
    ChildProcess.make(`${sdk}/build-tools/37.0.0/aapt`, [
      "dump",
      "badging",
      apk,
    ])
  );

  if (!matchesApk(badging, build, architectures)) {
    return yield* new CannotStart({
      message: "Unexpected APK package, version, debug flag or ABI.",
    });
  }

  const cwd = yield* fs.makeTempDirectoryScoped();
  const bundle = "assets/index.android.bundle";
  yield* run(ChildProcess.make("jar", ["xf", apk, bundle], { cwd }));
  const bytes = yield* fs.readFile(`${cwd}/${bundle}`);

  if (!Buffer.from(bytes).includes(build.EXPO_PUBLIC_CARRYALL_URL)) {
    return yield* new CannotStart({
      message: "Missing Carryall origin in the embedded bundle.",
    });
  }

  return yield* Effect.void;
});

const release = Command.make(
  "release",
  {
    variant: Flag.Literals("variant", ["preview", "production"]),
    origin: Flag.String("origin"),
    code: Flag.String("code"),
    abi: Flag.Literals("abi", ["arm64-v8a", "x86_64", "both"]),
  },
  Effect.fn("release")(function* assemble({ variant, origin, code, abi }) {
    const build = yield* Schema.decodeEffect(Release)({
      APP_VARIANT: variant,
      EXPO_PUBLIC_CARRYALL_URL: origin,
      ANDROID_VERSION_CODE: code,
    });

    const architectures: Abi[] =
      abi === "both" ? ["arm64-v8a", "x86_64"] : [abi];

    const fs = yield* FileSystem.FileSystem;
    yield* lockAndroid(folder);

    const options = {
      env: {
        ...build,
        CI: "1",
        NODE_ENV: "production",
        EXPO_NO_DOTENV: "1",
        TMPDIR: yield* fs.makeTempDirectoryScoped(),
      },
      extendEnv: true,
      stderr: "inherit",
      stdout: "inherit",
    } as const;

    yield* run(
      ChildProcess.make("bun", ["run", "prebuild", "--clean"], {
        ...options,
        cwd: mobile,
      })
    );
    yield* run(
      ChildProcess.make(
        "./gradlew",
        [
          ":app:assembleRelease",
          "--max-workers=3",
          "--no-daemon",
          "--no-build-cache",
          `-PreactNativeArchitectures=${architectures.join(",")}`,
        ],
        { ...options, cwd: `${mobile}/android` }
      )
    );

    const apk = `${mobile}/android/app/build/outputs/apk/release/app-release.apk`;
    yield* verify(apk, build, architectures);

    const directory = yield* fs.makeTempDirectory({
      directory: folder,
      prefix: "release-",
    });

    const output = `${directory}/carryall-${variant}-${code}-${abi}-test-only.apk`;
    yield* fs.copyFile(apk, output);

    yield* Console.log(`Test only. Sign outside the project shell before distribution.
${variant} 0.1.${code} (${abi}) ${origin}
${output}`);
  }, Effect.scoped)
);

if (import.meta.main) {
  runDev(Command.run(release, { version: "0.1.0" }));
}
