import { assert, describe, it } from "@effect/vitest";
import { Config, ConfigProvider, Effect, FileSystem, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  apkKey,
  cachedApk,
  mobile,
  fingerprintCommand,
} from "../../mobile/scripts/dev-apk.ts";
import { addresses, Emulator } from "../../mobile/scripts/dev.ts";
import { choosePort, loopback, tryLock } from "../dev/main.ts";
import { temporaryFolder, TestPlatform } from "./harness.ts";

describe("Android development", () => {
  it("uses only an explicit emulator serial for reverse forwarding", () => {
    assert.isTrue(Schema.is(Emulator)("emulator-5554"));
    assert.isFalse(Schema.is(Emulator)("192.168.1.1:5555"));

    const server = {
      url: "http://100.70.1.2:8401",
      serverPort: 43_211,
      pid: 1,
    };

    assert.deepStrictEqual(addresses(server, "emulator-5554", 8811), {
      api: "http://127.0.0.1:43211",
      metro: "http://127.0.0.1:8811",
      launch: "carryall-dev://?__expo_url=http%3A%2F%2F127.0.0.1%3A8811",
    });
    assert.deepStrictEqual(addresses(server, null, 8811), {
      api: server.url,
      metro: "http://100.70.1.2:8811",
      launch: "carryall-dev://?__expo_url=http%3A%2F%2F100.70.1.2%3A8811",
    });
  });

  it.effect("excludes duplicate launchers and releases locks on failure", () =>
    Effect.gen(function* test() {
      const path = `${yield* temporaryFolder}/running.lock`;

      yield* Effect.scoped(
        Effect.gen(function* first() {
          assert.isTrue(yield* tryLock(path));
          assert.isFalse(yield* tryLock(path));

          return yield* Effect.fail("stop");
        })
      ).pipe(Effect.ignore);

      assert.isTrue(yield* tryLock(path));
    }).pipe(Effect.provide(TestPlatform))
  );

  it.live("checks the phone forward address as well as loopback", () =>
    Effect.gen(function* test() {
      const directory = yield* temporaryFolder;
      const secondary = "127.0.0.2";

      const both = choosePort([loopback, secondary], "metro").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { XDG_CACHE_HOME: directory } })
          )
        )
      );

      const first = yield* Effect.scoped(both);
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.listen({
            hostname: secondary,
            port: first,
            socket: {
              data: (socket) => {
                socket.end();
              },
            },
          })
        ),
        (server) =>
          Effect.sync(() => {
            server.stop(true);
          })
      );
      assert.notStrictEqual(yield* both, first);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.live("allocates distinct ports before either Metro has bound", () =>
    Effect.gen(function* test() {
      const directory = yield* temporaryFolder;

      const reserve = choosePort([loopback], "metro").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { XDG_CACHE_HOME: directory } })
          )
        )
      );

      const [a, b] = yield* Effect.all([reserve, reserve], { concurrency: 2 });

      assert.notStrictEqual(a, b);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.live("keeps the API address on restart and skips a reserved port", () =>
    Effect.gen(function* test() {
      const directory = yield* temporaryFolder;

      const reserve = choosePort([loopback], "api").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { XDG_CACHE_HOME: directory } })
          )
        )
      );

      const first = yield* Effect.scoped(reserve);
      assert.isAtLeast(first, 9200);
      assert.isBelow(first, 9600);
      assert.strictEqual(yield* reserve, first);
      assert.notStrictEqual(yield* reserve, first);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.live(
    "reuses the native fingerprint across worktrees and JS edits but detects Kotlin changes",
    () =>
      Effect.gen(function* test() {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

        const nodePath = (yield* Config.NonEmptyString("PATH"))
          .split(":")
          .filter((part) => !part.includes("/bun-node-"))
          .join(":");

        const fixture = Effect.fnUntraced(function* fixture(
          name: string,
          source: string
        ) {
          const path = `${directory}/${name}`;
          const android = `${path}/modules/example/android`;
          yield* fs.makeDirectory(`${android}/src/main`, { recursive: true });
          yield* fs.makeDirectory(`${path}/scripts`);
          yield* fs.symlink(`${mobile}/node_modules`, `${path}/node_modules`);

          for (const file of [
            "app.config.ts",
            "package.json",
            "scripts/dev-apk.ts",
          ]) {
            yield* fs.copyFile(`${mobile}/${file}`, `${path}/${file}`);
          }

          yield* fs.writeFileString(
            `${path}/index.ts`,
            `export const name = "${name}"`
          );
          yield* fs.writeFileString(`${android}/src/main/Example.kt`, source);

          if (name !== "first") {
            yield* fs.makeDirectory(`${path}/android`);
            yield* fs.writeFileString(
              `${path}/android/build.gradle`,
              "generated"
            );
            yield* fs.makeDirectory(`${android}/build`);
            yield* fs.writeFileString(`${android}/build/result`, "ignored");
          }

          const hash = yield* spawner.string(
            fingerprintCommand(path).pipe(
              ChildProcess.setEnv({ PATH: nodePath })
            )
          );

          assert.match(hash, /^[a-f0-9]{64}$/u);

          return hash;
        });

        const [first, second, changed] = yield* Effect.all(
          [
            fixture("first", "package example"),
            fixture("second", "package example"),
            fixture("third", "package updated"),
          ],
          { concurrency: 2 }
        );

        assert.strictEqual(first, second);
        assert.notStrictEqual(first, changed);
      }).pipe(Effect.provide(TestPlatform)),
    60_000
  );

  it.live(
    "shares a completed APK across concurrent callers and retries failed builds",
    () =>
      Effect.gen(function* test() {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* temporaryFolder;
        const source = `${directory}/debug.apk`;
        const key = apkKey("native", "sdk", "java", "x86_64");

        assert.notStrictEqual(key, apkKey("changed", "sdk", "java", "x86_64"));
        assert.notStrictEqual(key, apkKey("native", "sdk2", "java", "x86_64"));
        assert.notStrictEqual(
          key,
          apkKey("native", "sdk", "java", "arm64-v8a")
        );
        yield* cachedApk(directory, key, Effect.fail("build failed")).pipe(
          Effect.ignore
        );
        assert.isFalse(yield* fs.exists(`${directory}/${key}.apk`));

        const build = cachedApk(
          directory,
          key,
          Effect.gen(function* compile() {
            yield* fs.writeFileString(source, "debug", { flag: "wx" });

            return source;
          })
        );

        const [a, b] = yield* Effect.all([build, build], { concurrency: 2 });

        assert.strictEqual(a, b);
        assert.strictEqual(yield* fs.readFileString(a), "debug");
      }).pipe(Effect.provide(TestPlatform))
  );
});
