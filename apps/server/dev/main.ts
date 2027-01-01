import { hostname, homedir } from "node:os";

import { BunRuntime, BunServices } from "@effect/platform-bun";
import {
  Config,
  Console,
  Effect,
  FileSystem,
  Layer,
  Option,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { Command, Flag } from "effect/cli";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { sampleDevices } from "./samples.ts";
import { seed } from "./seed.ts";

const firstPort = 8400;

const portCount = 400;

const firstPorts = {
  page: firstPort,
  metro: firstPort + portCount,
  api: firstPort + 2 * portCount,
};

export const loopback = "127.0.0.1";

export const root = Bun.fileURLToPath(
  new URL("../../..", import.meta.url)
).replace(/\/$/u, "");

export const folder = `${root}/.data`;

const data = `${folder}/server`;

const runningFile = `${folder}/running.json`;

const Port = Schema.Int.check(
  Schema.isBetween({ minimum: 1024, maximum: 65_535 })
);

const Running = Schema.fromJsonString(
  Schema.Struct({ pid: Schema.Int, url: Schema.String, serverPort: Port })
);

export interface DevServer {
  readonly url: string;
  readonly serverPort: number;
  readonly pid: number;
}

const services = Layer.mergeAll(BunServices.layer, FetchHttpClient.layer);

export class CannotStart extends Schema.TaggedError<CannotStart>()(
  "CannotStart",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  }
) {}

export const runDev = <E>(
  program: Effect.Effect<void, E, Layer.Success<typeof services>>
) => {
  BunRuntime.runMain(
    program.pipe(
      Effect.catchIf(Schema.is(CannotStart), ({ message }) =>
        Console.error(message).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            })
          )
        )
      ),
      Effect.provide(services)
    )
  );
};

export const tryLock = Effect.fnUntraced(function* tryLock(
  path: string,
  mode: "wait" | "once" = "once"
) {
  const child = yield* ChildProcess.make(
    "flock",
    [
      "--no-fork",
      ...(mode === "wait" ? [] : ["--nonblock"]),
      path,
      "sh",
      "-c",
      "echo ready; exec cat >/dev/null",
    ],
    { stdin: "pipe", stderr: "inherit" }
  );

  const ready = yield* Stream.runHead(child.stdout);

  if (Option.isSome(ready)) {
    return true;
  }

  if (mode === "wait" || (yield* child.exitCode) !== 1) {
    return yield* new CannotStart({ message: `Cannot lock ${path}.` });
  }

  return false;
});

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

export const cache = Config.NonEmptyString("XDG_CACHE_HOME").pipe(
  Config.withDefault(`${homedir()}/.cache`),
  Config.map((base) => `${base}/carryall`)
);

export const choosePort = Effect.fnUntraced(function* choosePort(
  hosts: readonly [string, ...string[]],
  service: keyof typeof firstPorts
) {
  const start = Number(Bun.hash(root) % BigInt(portCount));
  const base = firstPorts[service];
  const fs = yield* FileSystem.FileSystem;
  const locks = `${yield* cache}/ports`;
  yield* fs.makeDirectory(locks, { recursive: true });

  for (let step = 0; step < portCount; step += 1) {
    const port = base + ((start + step) % portCount);

    if (
      yield* Effect.isFailure(
        Effect.all(hosts.map((host) => tryPort(host, port)))
      )
    ) {
      continue;
    }

    if (yield* tryLock(`${locks}/${port}.lock`)) {
      return port;
    }
  }

  return yield* new CannotStart({ message: `No free port for ${service}.` });
});

const TailnetAddress = Schema.String.check(
  Schema.isPattern(
    /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/u
  )
);

const tailnetAddress = Effect.gen(function* tailnetAddress() {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const answer = yield* spawner.string(
    ChildProcess.make("tailscale", ["ip", "-4"], { stderr: "ignore" })
  );

  return yield* Schema.decodeEffect(TailnetAddress)(answer.trim());
}).pipe(Effect.orElseSucceed(() => loopback));

const answers = (url: string) =>
  HttpClient.get(`${url}/api/status`).pipe(
    Effect.timeout("2 seconds"),
    Effect.map(({ status }) => status === 200),
    Effect.orElseSucceed(() => false)
  );

const findRunning = Effect.fnUntraced(
  function* findRunning(host: string) {
    const fs = yield* FileSystem.FileSystem;
    const saved = yield* fs.readFileString(runningFile);
    const server = yield* Schema.decodeEffect(Running)(saved);
    const { pid, url, serverPort } = server;
    const port = Number(url.split(":").at(-1));

    if (
      url !== `http://${host}:${port}` ||
      !Number.isInteger(port) ||
      port < firstPort ||
      port >= firstPort + portCount ||
      !(yield* fs.exists(`/proc/${pid}`)) ||
      !(yield* answers(url)) ||
      !(yield* answers(`http://${loopback}:${serverPort}`))
    ) {
      return yield* new CannotStart({
        message: "Waiting for this checkout's server.",
      });
    }

    return server;
  },
  Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 120 }),
  Effect.mapError(
    (cause) =>
      new CannotStart({
        cause,
        message:
          "This checkout's dev server is busy. Try again when it is ready.",
      })
  )
);

const addSamples = Effect.gen(function* addSamples() {
  const fs = yield* FileSystem.FileSystem;
  const unfinished = `${folder}/unfinished`;
  yield* Console.log("Making sample files");
  yield* fs.remove(unfinished, { force: true, recursive: true });
  const count = yield* seed(unfinished);
  yield* fs.rename(unfinished, data);
  yield* Console.log(`Added ${count} samples`);
});

const announce = Effect.fnUntraced(function* announce({
  url,
  serverPort,
}: DevServer) {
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
    yield* Schema.encodeEffect(Running)({ pid: process.pid, url, serverPort })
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

export const withDevServer = <E, R>(
  { empty, fresh, phone }: { empty: boolean; fresh: boolean; phone?: boolean },
  use: (server: DevServer, existing: boolean) => Effect.Effect<void, E, R>
) =>
  Effect.scoped(
    Effect.gen(function* startDev() {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(folder, { recursive: true });
      const host = yield* tailnetAddress;

      if (phone === true && host === loopback) {
        return yield* new CannotStart({
          message: "Connect to Tailscale or choose --emulator emulator-PORT.",
        });
      }

      if (!(yield* tryLock(`${folder}/server.lock`))) {
        const server = yield* findRunning(host);

        return fresh
          ? yield* new CannotStart({
              message: `Stop the one running at ${server.url} first.`,
            })
          : yield* use(server, true);
      }

      yield* fs.remove(runningFile, { force: true });

      if (fresh) {
        yield* fs.remove(data, { force: true, recursive: true });
      }

      if (!empty && !(yield* fs.exists(data))) {
        yield* addSamples;
      }

      const port = yield* choosePort([host], "page");
      const serverPort = yield* choosePort([loopback], "api");
      const url = `http://${host}:${port}`;

      const server = { url, serverPort, pid: process.pid };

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
              CARRYALL_LISTEN: loopback,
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
        announce(server).pipe(Effect.andThen(() => use(server, false))),
      ]).pipe(
        Effect.ensuring(
          fs.remove(runningFile, { force: true }).pipe(Effect.ignore)
        )
      );
    })
  );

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
  (options) =>
    withDevServer(options, ({ url }, existing) =>
      existing ? Console.log(`Already running at ${url}`) : Effect.never
    )
).pipe(
  Command.withDescription(
    "Run this checkout's server and page with its own data and port"
  )
);

if (import.meta.main) {
  runDev(Command.run(dev, { version: "dev" }));
}
