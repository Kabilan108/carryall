import { Config, Console, Effect, FileSystem, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { cache, CannotStart, root, tryLock } from "../../server/dev/main.ts";

export const mobile = `${root}/apps/mobile`;

export const development = {
  APP_VARIANT: "development",
  CI: "1",
  NODE_ENV: "development",
};

export type Abi = "arm64-v8a" | "x86_64";

export const apkKey = (
  fingerprint: string,
  sdk: string,
  java: string,
  abi: Abi
) =>
  new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([fingerprint, sdk, java, abi]))
    .digest("hex");

const Fingerprint = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));

export const fingerprintCommand = (directory: string) =>
  ChildProcess.make(
    "node",
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      `${mobile}/scripts/dev-fingerprint.ts`,
    ],
    {
      cwd: directory,
      env: development,
      extendEnv: true,
      stderr: "inherit",
    }
  );

const nativeFingerprint = Effect.gen(function* nativeFingerprint() {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const hash = yield* spawner.string(fingerprintCommand(mobile));

  return yield* Schema.decodeEffect(Fingerprint)(hash.trim());
});

export const run = Effect.fnUntraced(function* run(
  command: ChildProcess.StandardCommand
) {
  const child = yield* command;
  const code = yield* child.exitCode;

  if (code !== 0) {
    return yield* new CannotStart({
      message: `${command.command} exited with code ${code}.`,
    });
  }

  return yield* Effect.void;
}, Effect.scoped);

const build = Effect.fnUntraced(function* build(abi: Abi) {
  const options = {
    env: development,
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
      [":app:assembleDebug", `-PreactNativeArchitectures=${abi}`],
      { ...options, cwd: `${mobile}/android` }
    )
  );

  return `${mobile}/android/app/build/outputs/apk/debug/app-debug.apk`;
});

export const cachedApk = <E, R>(
  directory: string,
  key: string,
  compile: Effect.Effect<string, E, R>
) =>
  Effect.scoped(
    Effect.gen(function* publish() {
      const fs = yield* FileSystem.FileSystem;
      const apk = `${directory}/${key}.apk`;
      yield* fs.makeDirectory(directory, { recursive: true });

      yield* tryLock(`${apk}.lock`, "wait");

      if (!(yield* fs.exists(apk))) {
        const source = yield* compile;
        const staging = yield* fs.makeTempDirectoryScoped({ directory });
        yield* fs.copyFile(source, `${staging}/debug.apk`);
        yield* fs.rename(`${staging}/debug.apk`, apk);
      }

      return apk;
    })
  );

export const developmentApk = Effect.fnUntraced(function* developmentApk(
  abi: Abi
) {
  const sdk = yield* Config.NonEmptyString("ANDROID_HOME");
  const java = yield* Config.NonEmptyString("JAVA_HOME");
  const fingerprint = yield* nativeFingerprint;
  const key = apkKey(fingerprint, sdk, java, abi);

  return yield* cachedApk(
    `${yield* cache}/android`,
    key,
    Effect.gen(function* compile() {
      yield* Console.log(`Building Carryall Dev for ${abi}`);
      const source = yield* build(abi);

      if ((yield* nativeFingerprint) !== fingerprint) {
        return yield* new CannotStart({
          message:
            "Native inputs changed during the build. Run dev:android again.",
        });
      }

      return source;
    })
  );
});
