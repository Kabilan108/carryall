import { connect, createServer } from "node:net";

import { Console, Effect, FileSystem, Option, Schedule, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  cache,
  CannotStart,
  choosePort,
  folder,
  loopback,
  runDev,
  tryLock,
  withDevServer,
} from "../../server/dev/main.ts";
import type { DevServer } from "../../server/dev/main.ts";
import { development, developmentApk, mobile, run } from "./dev-apk.ts";
import type { Abi } from "./dev-apk.ts";

export const Emulator = Schema.String.check(
  Schema.isPattern(/^emulator-\d+$/u)
);

const runningFile = `${folder}/android.json`;

const Android = Schema.fromJsonString(
  Schema.Struct({
    abi: Schema.Literals(["x86_64", "arm64-v8a"]),
    serial: Schema.NullOr(Emulator),
    port: Schema.Int.check(Schema.isBetween({ minimum: 8800, maximum: 9199 })),
    apk: Schema.String,
    pid: Schema.Int,
    api: Schema.String,
    metro: Schema.String,
    launch: Schema.String,
  })
);

export const addresses = (
  server: DevServer,
  serial: string | null,
  port: number
) => {
  const host = serial === null ? new URL(server.url).hostname : loopback;
  const metro = `http://${host}:${port}`;

  const api =
    serial === null ? server.url : `http://${loopback}:${server.serverPort}`;

  const launch = `carryall-dev://?__expo_url=${encodeURIComponent(metro)}`;

  return { api, metro, launch };
};

const show = ({ apk, api, metro, launch, abi }: typeof Android.Type) =>
  Console.log(`
Install Carryall Dev (dev.kabilan.carryall.dev, ${abi}) if needed:
${apk}
API    ${api}
Metro  ${metro}
Open this link on the device:
${launch}
`);

const ready = (metro: string) =>
  HttpClient.get(`${metro}/status`).pipe(
    Effect.flatMap((response) =>
      response.text.pipe(
        Effect.map(
          (text) =>
            response.headers["x-react-native-project-root"] ===
              encodeURI(mobile) && text === "packager-status:running"
        )
      )
    ),
    Effect.timeout("5 seconds"),
    Effect.orElseSucceed(() => false)
  );

const discover = Effect.fnUntraced(function* discover(
  serial: string | null,
  abi: Abi
) {
  const fs = yield* FileSystem.FileSystem;

  const message =
    "Android is already starting or running in this checkout. Check the original terminal.";

  const state = yield* fs.readFileString(runningFile).pipe(
    Effect.flatMap(Schema.decodeEffect(Android)),
    Effect.mapError((cause) => new CannotStart({ cause, message }))
  );

  if (
    state.serial !== serial ||
    state.abi !== abi ||
    !(yield* fs.exists(`/proc/${state.pid}`)) ||
    !(yield* ready(`http://${loopback}:${state.port}`))
  ) {
    return yield* new CannotStart({ message });
  }

  return yield* show(state);
});

const reverse = Effect.fnUntraced(function* reverse(
  serial: string,
  port: number
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const address = `tcp:${port}`;

  const adb = (...args: string[]) =>
    ChildProcess.make("adb", ["-s", serial, "reverse", ...args], {
      stderr: "inherit",
    });

  yield* Effect.acquireRelease(run(adb("--no-rebind", address, address)), () =>
    spawner.string(adb("--list")).pipe(
      Effect.flatMap((rules) =>
        rules
          .split("\n")
          .some((line) => line.trim().endsWith(` ${address} ${address}`))
          ? run(adb("--remove", address))
          : Effect.void
      ),
      Effect.catch(() =>
        Console.error(`Check adb -s ${serial} reverse --list for ${address}.`)
      )
    )
  );
});

const forward = (host: string, port: number) =>
  Effect.acquireRelease(
    Effect.callback<ReturnType<typeof createServer>, CannotStart>((resume) => {
      const server = createServer((device) => {
        const metro = connect(port, loopback);

        const close = () => {
          device.destroy();
          metro.destroy();
        };

        device.on("error", close).on("close", close);
        metro.on("error", close).on("close", close);
        device.pipe(metro);
        metro.pipe(device);
      });

      server.on("error", (error) => {
        resume(Effect.fail(new CannotStart({ message: error.message })));
      });
      server.listen(port, host, () => {
        resume(Effect.succeed(server));
      });
    }),
    (server) =>
      Effect.sync(() => {
        server.close();
      })
  );

const serve = Effect.fnUntraced(function* serve(
  server: DevServer,
  serial: string | null,
  abi: Abi,
  apk: string
) {
  const fs = yield* FileSystem.FileSystem;
  const port = yield* choosePort(loopback, "metro");
  const { api, metro, launch } = addresses(server, serial, port);

  const child = yield* ChildProcess.make(
    "node",
    [
      "node_modules/expo/bin/cli",
      "start",
      "--dev-client",
      "--localhost",
      "--port",
      String(port),
      "--scheme",
      "carryall-dev",
    ],
    {
      cwd: mobile,
      env: {
        ...development,
        CI: "0",
        EXPO_OFFLINE: "1",
        EXPO_PUBLIC_CARRYALL_URL: api,
        EXPO_PACKAGER_PROXY_URL: metro,
      },
      extendEnv: true,
      stdout: "inherit",
      stderr: "inherit",
      stdin: "ignore",
    }
  );

  const announce = Effect.gen(function* announce() {
    yield* ready(`http://${loopback}:${port}`).pipe(
      Effect.repeat({
        schedule: Schedule.spaced("250 millis"),
        until: (ok) => ok,
      }),
      Effect.timeoutOrElse({
        duration: "90 seconds",
        orElse: () =>
          Effect.fail(
            new CannotStart({
              message: "Metro didn't answer for this checkout.",
            })
          ),
      })
    );

    if (serial === null) {
      yield* forward(new URL(metro).hostname, port);
    } else {
      yield* reverse(serial, server.serverPort);
      yield* reverse(serial, port);
    }

    const state = {
      serial,
      abi,
      apk,
      pid: process.pid,
      port,
      api,
      metro,
      launch,
    };

    yield* fs.writeFileString(
      runningFile,
      yield* Schema.encodeEffect(Android)(state)
    );
    yield* show(state);

    return yield* Effect.never;
  });

  const stopped = child.exitCode.pipe(
    Effect.flatMap((code) =>
      Effect.fail(new CannotStart({ message: `Metro stopped (${code}).` }))
    )
  );

  const lostServer = fs.exists(`/proc/${server.pid}`).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("2 seconds"),
      until: (alive) => !alive,
    }),
    Effect.andThen(
      Effect.fail(new CannotStart({ message: "The dev server stopped." }))
    )
  );

  return yield* Effect.raceAllFirst([announce, stopped, lostServer]).pipe(
    Effect.ensuring(fs.remove(runningFile, { force: true }).pipe(Effect.ignore))
  );
});

const dev = Command.make(
  "dev:android",
  {
    emulator: Flag.String("emulator").pipe(
      Flag.withSchema(Emulator),
      Flag.optional
    ),
    abi: Flag.Literals("abi", ["arm64-v8a", "x86_64"]).pipe(Flag.optional),
  },
  Effect.fn("dev:android")(function* start({ emulator, abi }) {
    const fs = yield* FileSystem.FileSystem;
    const serial = Option.getOrNull(emulator);

    const architecture = Option.getOrElse(abi, () =>
      serial === null ? ("arm64-v8a" as const) : ("x86_64" as const)
    );

    yield* fs.makeDirectory(folder, { recursive: true });

    if (!(yield* tryLock(`${folder}/android.lock`))) {
      return yield* discover(serial, architecture);
    }

    yield* fs.remove(runningFile, { force: true });

    if (serial !== null) {
      const directory = yield* cache;
      yield* fs.makeDirectory(directory, { recursive: true });

      if (!(yield* tryLock(`${directory}/${serial}.lock`))) {
        return yield* new CannotStart({
          message: `${serial} is in use. Select a separate emulator for this checkout.`,
        });
      }
    }

    return yield* withDevServer(
      { empty: false, fresh: false },
      Effect.fnUntraced(function* startAndroid(server: DevServer) {
        if (serial === null && new URL(server.url).hostname === loopback) {
          return yield* new CannotStart({
            message: "Connect to Tailscale or choose --emulator emulator-PORT.",
          });
        }

        const apk = yield* developmentApk(architecture);

        return yield* serve(server, serial, architecture, apk);
      })
    );
  }, Effect.scoped)
);

if (import.meta.main) {
  runDev(Command.run(dev, { version: "dev" }));
}
