import { Config, Console, Effect, FileSystem, Schema, Stream } from "effect";
import { Command, Flag } from "effect/cli";
import { ChildProcess } from "effect/process";

import { CannotStart, folder, runDev, tryLock } from "../../server/dev/main.ts";
import { appConfig, Release } from "../app.config.ts";
import packageJson from "../package.json" with { type: "json" };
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
    badging.split("\n").includes(`application-label:'${config.name}'`) &&
    !badging.includes("application-debuggable") &&
    native?.length === architectures.length &&
    architectures.every((abi) => native.includes(`'${abi}'`))
  );
};

export const matchesManifest = (
  manifest: string,
  build: typeof Release.Type
) => {
  const config = appConfig(build);
  const cleartext = build.APP_VARIANT === "preview" ? "0xffffffff" : "0x0";

  const main = manifest
    .split(/^ {6}E: /mu)
    .find(
      (section) =>
        section.startsWith("activity ") &&
        section.includes(
          `android:name(0x01010003)="${config.android?.package}.MainActivity"`
        )
    );

  return (
    manifest
      .split("\n")
      .some(
        (line) =>
          line.trim() ===
          `A: android:usesCleartextTraffic(0x010104ec)=(type 0x12)${cleartext}`
      ) &&
    main
      ?.split("E: intent-filter ")
      .some(
        (intent) =>
          intent.includes('"android.intent.action.VIEW"') &&
          intent.includes(`android:scheme(0x01010027)="${config.scheme}"`)
      ) === true
  );
};

export const matchesOrigin = (line: string, origin: string) =>
  /^s\d+\[ASCII, \d+\.\.\d+\]: (?<value>.+)$/u.exec(line)?.groups?.value ===
  origin;

export const checkedOutput = Effect.fnUntraced(function* checkedOutput(
  command: ChildProcess.StandardCommand,
  keep: (line: string) => boolean = () => true
) {
  const child = yield* command;

  const lines = yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter(keep),
    Stream.runCollect
  );

  const code = yield* child.exitCode;

  if (code !== 0) {
    return yield* new CannotStart({
      message: `${command.command} exited with code ${code}.`,
    });
  }

  return lines.join("\n");
}, Effect.scoped);

export const buildEnvironment = Effect.fnUntraced(function* buildEnvironment(
  build: typeof Release.Type
) {
  const sdk = yield* Config.NonEmptyString("ANDROID_HOME");
  const fs = yield* FileSystem.FileSystem;
  const tmp = yield* fs.makeTempDirectoryScoped();

  return {
    ...build,
    PATH: yield* Config.NonEmptyString("PATH"),
    HOME: yield* Config.NonEmptyString("HOME"),
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
    JAVA_HOME: yield* Config.NonEmptyString("JAVA_HOME"),
    CI: "1",
    NODE_ENV: "production",
    EXPO_NO_DOTENV: "1",
    EXPO_METRO_CACHE_OUTPUT_DIR: `${tmp}/metro-cache`,
    TMPDIR: tmp,
  };
});

const verify = Effect.fnUntraced(function* verify(
  apk: string,
  env: Effect.Success<ReturnType<typeof buildEnvironment>>,
  architectures: readonly Abi[]
) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  const options = { cwd, env, stderr: "inherit" } as const;
  const aapt = `${env.ANDROID_HOME}/build-tools/37.0.0/aapt`;

  const badging = yield* checkedOutput(
    ChildProcess.make(aapt, ["dump", "badging", apk], options)
  );

  if (!matchesApk(badging, env, architectures)) {
    return yield* new CannotStart({
      message: "Unexpected APK package, label, version, debug flag or ABI.",
    });
  }

  const manifest = yield* checkedOutput(
    ChildProcess.make(
      aapt,
      ["dump", "xmltree", apk, "AndroidManifest.xml"],
      options
    )
  );

  if (!matchesManifest(manifest, env)) {
    return yield* new CannotStart({
      message: "Unexpected APK cleartext policy or URL scheme.",
    });
  }

  const bundle = "assets/index.android.bundle";
  yield* run(ChildProcess.make("jar", ["xf", apk, bundle], options));

  const hermesc = Bun.resolveSync(
    "hermes-compiler/hermesc/linux64-bin/hermesc",
    Bun.resolveSync("react-native/package.json", mobile)
  );

  const found = yield* checkedOutput(
    ChildProcess.make(hermesc, ["-b", "-dump-bytecode", bundle], options),
    (line) => matchesOrigin(line, env.EXPO_PUBLIC_CARRYALL_URL)
  );

  if (!found) {
    return yield* new CannotStart({
      message: "Missing Carryall origin in the embedded bundle.",
    });
  }

  return yield* Effect.void;
});

export const release = Command.make(
  "release",
  {
    variant: Flag.Literals("variant", ["preview", "production"]),
    origin: Flag.String("origin"),
    code: Flag.String("code"),
    abi: Flag.Literals("abi", ["arm64-v8a", "x86_64", "both"]),
    confirmLive: Flag.Boolean("confirm-live").pipe(
      Flag.withDescription("Confirm a build for the live Carryall app"),
      Flag.withDefault(false)
    ),
  },
  Effect.fn("release")(function* assemble({
    variant,
    origin,
    code,
    abi,
    confirmLive,
  }) {
    if (variant === "production" && !confirmLive) {
      return yield* new CannotStart({
        message:
          "Production builds target the live Carryall app. Use --variant preview for testing. Add --confirm-live only when the user asked for a production release.",
      });
    }

    if (variant === "preview" && confirmLive) {
      return yield* new CannotStart({
        message: "Remove --confirm-live. It is only for --variant production.",
      });
    }

    const build = yield* Schema.decodeEffect(Release)({
      APP_VARIANT: variant,
      EXPO_PUBLIC_CARRYALL_URL: origin,
      ANDROID_VERSION_CODE: code,
    });

    const architectures: Abi[] =
      abi === "both" ? ["arm64-v8a", "x86_64"] : [abi];

    const fs = yield* FileSystem.FileSystem;
    yield* lockAndroid(folder);

    const env = yield* buildEnvironment(build);

    const options = {
      env,
      stderr: "inherit",
      stdout: "inherit",
    } as const;

    yield* run(
      ChildProcess.make(
        "node",
        [
          "node_modules/expo/bin/cli",
          "prebuild",
          "--platform",
          "android",
          "--no-install",
          "--clean",
        ],
        {
          ...options,
          cwd: mobile,
        }
      )
    );
    yield* run(
      ChildProcess.make(
        "./gradlew",
        [
          ":app:assembleRelease",
          "--max-workers=3",
          "--no-daemon",
          "--no-build-cache",
          "--no-configuration-cache",
          `-Pandroid.aapt2FromMavenOverride=${env.ANDROID_HOME}/build-tools/37.0.0/aapt2`,
          "-Pandroid.builder.sdkDownload=false",
          `-PreactNativeArchitectures=${architectures.join(",")}`,
        ],
        { ...options, cwd: `${mobile}/android` }
      )
    );

    const apk = `${mobile}/android/app/build/outputs/apk/release/app-release.apk`;
    yield* verify(apk, env, architectures);

    const directory = yield* fs.makeTempDirectory({
      directory: folder,
      prefix: "release-",
    });

    const output = `${directory}/carryall-${variant}-${code}-${abi}-test-only.apk`;
    yield* fs.copyFile(apk, output);

    yield* Console.log(`Test only. Sign outside the project shell before distribution.
${variant} ${packageJson.version} (code ${code}) (${abi}) ${origin}
${output}`);

    return yield* Effect.void;
  }, Effect.scoped)
);

if (import.meta.main) {
  runDev(Command.run(release, { version: packageJson.version }));
}
