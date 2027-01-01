import { hostname } from "node:os";

import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Layer, Schedule, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { sampleDevices } from "./samples.ts";
import { seed } from "./seed.ts";

const firstPort = 8400;

const portCount = 400;

const loopback = "127.0.0.1";

const root = new URL("../../..", import.meta.url).pathname.replace(/\/$/u, "");

const folder = `${root}/.data`;

const data = `${folder}/server`;

const runningFile = `${folder}/running.json`;

const Running = Schema.fromJsonString(
  Schema.Struct({ pid: Schema.Int, url: Schema.String })
);

class CannotStart extends Schema.TaggedError<CannotStart>()("CannotStart", {
  message: Schema.String,
}) {}

const tryPort = (host: string, wanted: number) =>
  Effect.try({
    catch: () => new CannotStart({ message: `Port ${wanted} is taken.` }),
    try: () => {
      const listener = Bun.listen({
        hostname: host,
        port: wanted,
        socket: {
          data: (socket) => {
            socket.end();
          },
        },
      });

      const { port } = listener;
      listener.stop(true);

      return port;
    },
  });

const choosePort = Effect.fnUntraced(function* choosePort(host: string) {
  const start = Number(Bun.hash(root) % BigInt(portCount));

  return yield* Effect.firstSuccessOf(
    Array.from({ length: portCount }, (_, step) =>
      tryPort(host, firstPort + ((start + step) % portCount))
    )
  );
});

const tailnetAddress = Effect.gen(function* tailnetAddress() {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const answer = yield* spawner.string(
    ChildProcess.make("tailscale", ["ip", "-4"], { stderr: "ignore" })
  );

  return /^[\d.]+/u.exec(answer)?.[0] ?? loopback;
}).pipe(Effect.orElseSucceed(() => loopback));

const answers = (url: string) =>
  HttpClient.get(`${url}/api/status`).pipe(
    Effect.timeout("2 seconds"),
    Effect.map(({ status }) => status === 200),
    Effect.orElseSucceed(() => false)
  );

const findRunning = Effect.gen(function* findRunning() {
  const fs = yield* FileSystem.FileSystem;
  const saved = yield* fs.readFileString(runningFile);
  const { pid, url } = yield* Schema.decodeEffect(Running)(saved);
  const isAlive = yield* fs.exists(`/proc/${pid}`);

  return isAlive && (yield* answers(url)) ? url : null;
}).pipe(Effect.orElseSucceed(() => null));

const addSamples = Effect.gen(function* addSamples() {
  const fs = yield* FileSystem.FileSystem;
  const unfinished = `${folder}/unfinished`;
  yield* Console.log("Making sample files");
  yield* fs.remove(unfinished, { force: true, recursive: true });
  const count = yield* seed(unfinished);
  yield* fs.rename(unfinished, data);
  yield* Console.log(`Added ${count} samples`);
});

const announce = Effect.fnUntraced(function* announce(url: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* answers(url).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("200 millis"),
      until: (ready) => ready,
    }),
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () =>
        Effect.fail(new CannotStart({ message: "The server didn't answer." })),
    })
  );

  yield* fs.writeFileString(
    runningFile,
    yield* Schema.encodeEffect(Running)({ pid: process.pid, url })
  );

  yield* Console.log(`
Carryall is ready at ${url}
Use the command line on it with CARRYALL_URL=${url} bun apps/cli/src/main.ts
`);
});

const keepRunning = Effect.fnUntraced(function* keepRunning(
  name: string,
  command: ChildProcess.Command
) {
  const child = yield* command;
  const code = yield* child.exitCode;

  return yield* new CannotStart({ message: `The ${name} stopped (${code}).` });
});

const dev = Command.make(
  "dev",
  {
    empty: Flag.Boolean("empty").pipe(
      Flag.withDescription("Start without samples"),
      Flag.withDefault(false)
    ),
    fresh: Flag.Boolean("fresh").pipe(
      Flag.withDescription("Delete this checkout's data first"),
      Flag.withDefault(false)
    ),
  },
  Effect.fn("dev")(function* startDev({ empty, fresh }) {
    const fs = yield* FileSystem.FileSystem;
    const running = yield* findRunning;

    if (running !== null) {
      return fresh
        ? yield* new CannotStart({
            message: `Stop the one running at ${running} first.`,
          })
        : yield* Console.log(`Already running at ${running}`);
    }

    yield* fs.makeDirectory(folder, { recursive: true });

    if (fresh) {
      yield* fs.remove(data, { force: true, recursive: true });
    }

    if (!empty && !(yield* fs.exists(data))) {
      yield* addSamples;
    }

    const host = yield* tailnetAddress;
    const port = yield* choosePort(host);
    const serverPort = yield* tryPort(loopback, 0);
    const url = `http://${host}:${port}`;

    const options = {
      extendEnv: true,
      stderr: "inherit",
      stdout: "inherit",
    } as const;

    return yield* Effect.raceAllFirst([
      keepRunning(
        "server",
        ChildProcess.make("bun", ["--watch", "src/main.ts"], {
          ...options,
          cwd: `${root}/apps/server`,
          env: {
            CARRYALL_DATA: data,
            CARRYALL_DEVICE_KINDS: JSON.stringify({
              ...sampleDevices,
              [hostname()]: "server",
            }),
            CARRYALL_MIN_FREE_BYTES: "1000000000",
            CARRYALL_PORT: `${serverPort}`,
            CARRYALL_SELF: hostname(),
          },
        })
      ),
      keepRunning(
        "page",
        ChildProcess.make("node", ["node_modules/vite/bin/vite.js"], {
          ...options,
          cwd: `${root}/apps/web`,
          env: {
            CARRYALL_DEV_HOST: host,
            CARRYALL_DEV_PORT: `${port}`,
            CARRYALL_DEV_SERVER: `http://${loopback}:${serverPort}`,
          },
        })
      ),
      announce(url).pipe(Effect.andThen(Effect.never)),
    ]).pipe(
      Effect.ensuring(
        fs.remove(runningFile, { force: true }).pipe(Effect.ignore)
      )
    );
  }, Effect.scoped)
).pipe(
  Command.withDescription(
    "Run this checkout's server and page with its own data and port"
  )
);

BunRuntime.runMain(
  Command.run(dev, { version: "dev" }).pipe(
    Effect.catchTag("CannotStart", ({ message }) =>
      Console.error(message).pipe(
        Effect.andThen(
          Effect.sync(() => {
            process.exitCode = 1;
          })
        )
      )
    ),
    Effect.provide(Layer.mergeAll(BunServices.layer, FetchHttpClient.layer))
  )
);
