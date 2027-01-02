import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Schema } from "effect";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { tryLock } from "../../server/dev/main.ts";
import { temporaryFolder, TestPlatform } from "../../server/test/harness.ts";
import { appConfig, Release } from "../app.config.ts";
import {
  buildEnvironment,
  checkedOutput,
  lockAndroid,
  matchesApk,
  matchesManifest,
  matchesOrigin,
  release,
} from "../scripts/release.ts";

const preview = {
  APP_VARIANT: "preview",
  EXPO_PUBLIC_CARRYALL_URL: "http://127.0.0.1:9401",
  ANDROID_VERSION_CODE: "1",
} as const;

const production = {
  APP_VARIANT: "production",
  EXPO_PUBLIC_CARRYALL_URL: "https://carryall.example",
  ANDROID_VERSION_CODE: "2100000000",
} as const;

const valid = Schema.is(Release);

const attempt = Effect.fnUntraced(function* attempt(
  build: typeof Release.Type,
  ...flags: string[]
) {
  const started: string[] = [];

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      started.push(
        ChildProcess.isStandardCommand(command) ? command.command : "pipe"
      );
    }).pipe(Effect.andThen(Effect.die("Stopped at the first process.")))
  );

  const exit = yield* Command.runWith(release, { version: "test" })([
    "--variant",
    build.APP_VARIANT,
    "--origin",
    build.EXPO_PUBLIC_CARRYALL_URL,
    "--code",
    build.ANDROID_VERSION_CODE,
    "--abi",
    "x86_64",
    ...flags,
  ]).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.exit
  );

  return { started, outcome: String(exit) };
});

const overrides = {
  __EXPO_EAGER_BUNDLE_OPTIONS: "stale",
  EXPO_METRO_CACHE_RESTORE_DIR: "/shared/metro",
  EXPO_NO_CLIENT_ENV_VARS: "1",
  EXPO_PUBLIC_OTHER: "unrelated",
  GRADLE_OPTS: "-Dunexpected=true",
  ORG_GRADLE_PROJECT_reactNativeArchitectures: "other",
  NODE_OPTIONS: "--inspect",
};

describe("Android releases", () => {
  it("keeps the three installations separate", () => {
    const dev = appConfig({ APP_VARIANT: "development" });
    const test = appConfig(preview);
    const prod = appConfig(production);

    assert.strictEqual(dev.name, "Carryall Dev");
    assert.strictEqual(dev.scheme, "carryall-dev");
    assert.strictEqual(dev.android?.package, "dev.kabilan.carryall.dev");
    assert.strictEqual(dev.version, "0.1.0");
    assert.isUndefined(dev.android?.versionCode);

    assert.strictEqual(test.name, "Carryall Preview");
    assert.strictEqual(test.scheme, "carryall-preview");
    assert.strictEqual(test.android?.package, "dev.kabilan.carryall.preview");
    assert.strictEqual(test.version, "0.1.1");
    assert.strictEqual(test.android?.versionCode, 1);

    assert.strictEqual(prod.name, "Carryall");
    assert.strictEqual(prod.scheme, "carryall");
    assert.strictEqual(prod.android?.package, "dev.kabilan.carryall");
    assert.strictEqual(prod.version, "0.1.2100000000");
    assert.strictEqual(prod.android?.versionCode, 2_100_000_000);

    for (const config of [dev, test, prod]) {
      assert.deepStrictEqual(
        config.plugins?.find((plugin) => plugin[0] === "expo-build-properties"),
        [
          "expo-build-properties",
          { android: { usesCleartextTraffic: config !== prod } },
        ]
      );
    }
  });

  it.effect("refuses a production build without --confirm-live", () =>
    Effect.gen(function* test() {
      for (const flags of [[], ["--confirm-live=false"]]) {
        const { started, outcome } = yield* attempt(production, ...flags);
        assert.deepStrictEqual(started, []);
        assert.match(outcome, /Add --confirm-live only when/u);
      }
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("refuses --confirm-live on a preview build", () =>
    Effect.gen(function* test() {
      const { started, outcome } = yield* attempt(preview, "--confirm-live");
      assert.deepStrictEqual(started, []);
      assert.match(outcome, /Remove --confirm-live/u);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("goes on to the build lock once the flags agree", () =>
    Effect.gen(function* test() {
      const live = yield* attempt(production, "--confirm-live");
      assert.deepStrictEqual(live.started, ["flock"]);

      const testing = yield* attempt(preview);
      assert.deepStrictEqual(testing.started, ["flock"]);
    }).pipe(Effect.provide(TestPlatform))
  );

  it("requires an explicit decimal version code for each release", () => {
    for (const build of [preview, production]) {
      assert.isTrue(valid(build));

      for (const code of [
        undefined,
        "",
        "0",
        "01",
        "-1",
        "1.2",
        "1e2",
        "2100000001",
      ]) {
        assert.isFalse(valid({ ...build, ANDROID_VERSION_CODE: code }));
      }
    }
  });

  it("requires HTTPS in production and a loopback or tailnet development origin in preview", () => {
    assert.isFalse(
      valid({
        ...production,
        EXPO_PUBLIC_CARRYALL_URL: "http://carryall.example",
      })
    );
    assert.isTrue(
      valid({ ...preview, EXPO_PUBLIC_CARRYALL_URL: "http://100.70.1.2:8401" })
    );

    for (const url of [
      "https://carryall.example",
      "http://100.128.1.2:8401",
      "http://127.0.0.1:99999",
      "http://127.0.0.1",
    ]) {
      assert.isFalse(valid({ ...preview, EXPO_PUBLIC_CARRYALL_URL: url }));
    }

    for (const build of [preview, production]) {
      for (const suffix of ["/", "/api", "?q=1", "#fragment"]) {
        assert.isFalse(
          valid({
            ...build,
            EXPO_PUBLIC_CARRYALL_URL: build.EXPO_PUBLIC_CARRYALL_URL + suffix,
          })
        );
      }

      assert.isFalse(valid({ ...build, EXPO_PUBLIC_CARRYALL_URL: undefined }));
    }
  });

  it("rejects noncanonical hosts, malformed labels and production loopback", () => {
    for (const url of [
      "https://localhost",
      "https://service.localhost:8080",
      "https://127.0.0.1",
      "https://127.30.0.2:9401",
      "https://0.0.0.0",
      "https://0177.0.0.1",
      "https://2130706433",
      "https://foo..example",
      "https://-bad.example",
      "https://bad-.example",
      "https://bad.example.",
      "https://bad.example:0",
      "https://bad.example:443",
      "https://BAD.example",
      "https://bad.example:99999",
      "https://user@bad.example",
      `https://${"a".repeat(64)}.example`,
      `https://${"abc.".repeat(64)}example`,
    ]) {
      assert.isFalse(
        valid({ ...production, EXPO_PUBLIC_CARRYALL_URL: url }),
        url
      );
    }

    for (const url of [
      "http://100.100.010.1:8401",
      "http://127.0.0.1:80",
      "https://localhost:443",
      "http://100.100.0.999:8401",
    ]) {
      assert.isFalse(valid({ ...preview, EXPO_PUBLIC_CARRYALL_URL: url }), url);
    }

    assert.isTrue(
      valid({
        ...production,
        EXPO_PUBLIC_CARRYALL_URL: "https://my-server.example.test:9443",
      })
    );
  });

  it.effect(
    "isolates Expo, Metro and Gradle from the caller's build options",
    () =>
      Effect.gen(function* test() {
        const first = yield* buildEnvironment(preview);
        const second = yield* buildEnvironment(preview);

        assert.notStrictEqual(first.TMPDIR, second.TMPDIR);
        assert.strictEqual(
          first.EXPO_METRO_CACHE_OUTPUT_DIR,
          `${first.TMPDIR}/metro-cache`
        );
        assert.strictEqual(first.EXPO_NO_DOTENV, "1");
        assert.strictEqual(
          first.EXPO_PUBLIC_CARRYALL_URL,
          preview.EXPO_PUBLIC_CARRYALL_URL
        );

        for (const key of Object.keys(overrides)) {
          assert.notProperty(first, key);
        }
      }).pipe(
        Effect.provide([
          TestPlatform,
          ConfigProvider.layer(
            ConfigProvider.fromEnv({
              env: {
                HOME: "/home/test",
                JAVA_HOME: "/jdk",
                ANDROID_HOME: "/sdk",
                PATH: "/bin",
                EXPO_METRO_CACHE_OUTPUT_DIR: "/shared/metro",
                EXPO_PUBLIC_CARRYALL_URL: "http://127.0.0.1:940",
                ...overrides,
              },
            })
          ),
        ])
      )
  );

  it.live("refuses partial output when an inspection tool fails", () =>
    Effect.gen(function* test() {
      const command = ChildProcess.make("sh", ["-c", "echo partial; exit 3"]);
      const failure = yield* Effect.flip(checkedOutput(command));
      assert.match(failure.message, /exited with code 3/u);
    }).pipe(Effect.provide(TestPlatform))
  );

  it("checks the merged application policy and main activity scheme", () => {
    const manifest = `      A: android:usesCleartextTraffic(0x010104ec)=(type 0x12)0xffffffff
      E: activity (line=101)
        A: android:name(0x01010003)="dev.kabilan.carryall.preview.MainActivity"
        E: intent-filter (line=113)
          E: action (line=114)
            A: android:name(0x01010003)="android.intent.action.VIEW"
          E: data (line=119)
            A: android:scheme(0x01010027)="carryall-preview"`;

    assert.isTrue(matchesManifest(manifest, preview));
    assert.isFalse(
      matchesManifest(manifest.replace("carryall-preview", "carryall"), preview)
    );
    assert.isFalse(
      matchesManifest(manifest.replace("0xffffffff", "0x0"), preview)
    );
    assert.isFalse(
      matchesManifest(
        manifest.replace("MainActivity", "OtherActivity"),
        preview
      )
    );

    const prod = manifest.replace(".preview", "").replace("-preview", "");
    assert.isFalse(matchesManifest(prod, production));
    assert.isTrue(
      matchesManifest(prod.replace("0xffffffff", "0x0"), production)
    );
  });

  it("matches an entire Hermes string entry, including the port", () => {
    const line = "s4716[ASCII, 353281..353301]: http://127.0.0.1:9401";
    assert.isTrue(matchesOrigin(line, preview.EXPO_PUBLIC_CARRYALL_URL));
    assert.isFalse(matchesOrigin(line, "http://127.0.0.1:940"));
    assert.isFalse(
      matchesOrigin(`${line}/api`, preview.EXPO_PUBLIC_CARRYALL_URL)
    );
    assert.isFalse(
      matchesOrigin(
        "source: http://127.0.0.1:9401",
        preview.EXPO_PUBLIC_CARRYALL_URL
      )
    );
  });

  it("checks the built APK against the requested release", () => {
    const badging = `package: name='dev.kabilan.carryall.preview' versionCode='1' versionName='0.1.1' platformBuildVersionCode='37'
application-label:'Carryall Preview'
native-code: 'x86_64'`;

    assert.isTrue(matchesApk(badging, preview, ["x86_64"]));
    assert.isFalse(
      matchesApk(badging.replace("Carryall Preview", "Carryall"), preview, [
        "x86_64",
      ])
    );
    assert.isFalse(matchesApk(badging, production, ["x86_64"]));
    assert.isFalse(
      matchesApk(badging, { ...preview, ANDROID_VERSION_CODE: "2" }, ["x86_64"])
    );
    assert.isFalse(
      matchesApk(`${badging}\napplication-debuggable`, preview, ["x86_64"])
    );
    assert.isFalse(matchesApk(badging, preview, ["arm64-v8a"]));
    assert.isFalse(matchesApk(badging, preview, ["arm64-v8a", "x86_64"]));
    assert.isTrue(
      matchesApk(`${badging} 'arm64-v8a'`, preview, ["arm64-v8a", "x86_64"])
    );
  });

  it.live("shares the launcher lock and refuses a concurrent build", () =>
    Effect.gen(function* test() {
      const directory = yield* temporaryFolder;
      const path = `${directory}/android.lock`;

      yield* Effect.scoped(
        Effect.gen(function* launcher() {
          assert.isTrue(yield* tryLock(path));
          const error = yield* Effect.flip(lockAndroid(directory));
          assert.match(error.message, /dev:android/u);
        })
      );

      yield* lockAndroid(directory);
      assert.isFalse(yield* tryLock(path));
      assert.isTrue(yield* Effect.isFailure(lockAndroid(directory)));
    }).pipe(Effect.provide(TestPlatform))
  );
});
