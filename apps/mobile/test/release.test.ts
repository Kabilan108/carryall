import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { tryLock } from "../../server/dev/main.ts";
import { temporaryFolder, TestPlatform } from "../../server/test/harness.ts";
import { appConfig, Release } from "../app.config.ts";
import { lockAndroid, matchesApk } from "../scripts/release.ts";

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

  it("checks the built APK against the requested release", () => {
    const badging = `package: name='dev.kabilan.carryall.preview' versionCode='1' versionName='0.1.1' platformBuildVersionCode='37'
native-code: 'x86_64'`;

    assert.isTrue(matchesApk(badging, preview, ["x86_64"]));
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
