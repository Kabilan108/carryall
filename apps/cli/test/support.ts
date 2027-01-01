import { Carryall } from "@carryall/client/api";
import {
  Alias,
  ItemId,
  ItemKind,
  Sender,
  Sha256,
} from "@carryall/contracts/domain";
import {
  BunHttpClient,
  BunServices,
  BunSocket,
  BunSocketServer,
} from "@effect/platform-bun";
import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Socket } from "effect/socket";
import { vi } from "vitest";

vi.setConfig({ hookTimeout: 30_000, testTimeout: 30_000 });

const { execPath } = process;

const cliPath = Bun.fileURLToPath(new URL("../src/main.ts", import.meta.url));

const serverPath = Bun.fileURLToPath(
  new URL("../../server/src/main.ts", import.meta.url)
);

export interface Line {
  readonly url: string;
  forwarded: number;
  cutAfter: number;
  stallAfter: number;
}

const openLine = Effect.fnUntraced(function* openLine(serverPort: number) {
  const listener = yield* BunSocketServer.make({ host: "127.0.0.1", port: 0 });
  const { address } = listener;

  const line: Line = {
    cutAfter: Number.POSITIVE_INFINITY,
    forwarded: 0,
    stallAfter: Number.POSITIVE_INFINITY,
    url: `http://127.0.0.1:${"port" in address ? address.port : 0}`,
  };

  yield* listener
    .run(
      Effect.fnUntraced(
        function* forward(client) {
          const upstream = yield* BunSocket.makeNet({
            host: "127.0.0.1",
            port: serverPort,
          });

          let stalled = false;
          const toServer = yield* upstream.writer;
          const toClient = yield* client.writer;

          const sending = Stream.runForEach(
            Socket.toStream(client),
            (bytes) => {
              stalled ||= line.forwarded > line.stallAfter;

              if (stalled) {
                return Effect.void;
              }

              line.forwarded += bytes.length;

              if (line.forwarded > line.cutAfter) {
                line.cutAfter = Number.POSITIVE_INFINITY;

                return Effect.interrupt;
              }

              return toServer.write(bytes);
            }
          );

          const receiving = Stream.runForEach(
            Socket.toStream(upstream),
            toClient.write
          );

          yield* Effect.raceFirst(sending, receiving);
        },
        Effect.scoped,
        (forwarding) => Effect.ignoreCause(forwarding)
      )
    )
    .pipe(Effect.forkScoped);

  return line;
});

export interface RunOptions {
  readonly env?: Record<string, string>;
  readonly input?: string;
  readonly url?: string;
}

const freePort = Effect.sync(() => {
  const probe = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (socket) => {
        socket.end();
      },
    },
  });

  probe.stop(true);

  return probe.port;
});

const memoryFolder = "/dev/shm";

const makeBench = Effect.gen(function* makeBench() {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const PATH = yield* Config.String("PATH");

  const prefix = "carry-test-";

  const folder = yield* fs.makeTempDirectoryScoped(
    (yield* fs.exists(memoryFolder))
      ? { directory: memoryFolder, prefix }
      : { prefix }
  );

  const data = paths.join(folder, "data");
  const files = paths.join(folder, "files");
  yield* fs.makeDirectory(data);
  yield* fs.makeDirectory(files);

  const port = yield* freePort;

  yield* spawner.spawn(
    ChildProcess.make(execPath, [serverPath], {
      env: {
        CARRYALL_DATA: data,
        CARRYALL_MIN_FREE_BYTES: "0",
        CARRYALL_PORT: `${port}`,
        CARRYALL_SELF: "testbox",
        PATH,
      },
      killSignal: "SIGKILL",
      stderr: "inherit",
      stdin: "ignore",
      stdout: "ignore",
    })
  );

  const url = `http://127.0.0.1:${port}`;

  yield* HttpClient.get(`${url}/api/status`).pipe(
    Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 100 })
  );

  const start = (args: readonly string[], options: RunOptions = {}) =>
    spawner.spawn(
      ChildProcess.make(execPath, [cliPath, ...args], {
        cwd: files,
        env: {
          CARRYALL_URL: options.url ?? url,
          HOME: folder,
          PATH,
          TZ: "UTC",
          TMPDIR: folder,
          ...options.env,
        },
        stdin:
          options.input === undefined
            ? "ignore"
            : Stream.make(new TextEncoder().encode(options.input)),
      })
    );

  const run = Effect.fnUntraced(function* run(
    args: readonly string[],
    options?: RunOptions
  ) {
    const child = yield* start(args, options);

    const [stdout, stderr, code] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(child.stdout)),
        Stream.mkString(Stream.decodeText(child.stderr)),
        child.exitCode,
      ],
      { concurrency: 3 }
    );

    return { code: Number(code), stderr, stdout };
  }, Effect.scoped);

  const json = <S extends Schema.ConstraintCodec<unknown, unknown>>(
    schema: S,
    args: readonly string[],
    options?: RunOptions
  ) =>
    run([...args, "--json"], options).pipe(
      Effect.flatMap(({ stdout }) =>
        Schema.decodeEffect(Schema.fromJsonString(schema))(stdout)
      )
    );

  return {
    data,
    file: (name: string) => paths.join(files, name),
    json,
    line: openLine(port),
    run,
    start,
    state: paths.join(folder, ".local/state/carryall/uploads"),
    url,
  };
});

export class Bench extends Context.Service<
  Bench,
  Effect.Success<typeof makeBench>
>()("@carryall/cli/test/support/Bench") {
  static readonly layer = Layer.effect(Bench, makeBench).pipe(
    Layer.provide(BunHttpClient.layer),
    Layer.provideMerge(BunServices.layer)
  );
}

export const Described = Schema.Struct({
  addedBy: Sender,
  alias: Schema.NullOr(Schema.String),
  expiresAt: Schema.NullOr(Schema.Int),
  from: Schema.String,
  id: Schema.String,
  kept: Schema.Boolean,
  kind: Schema.Literals([...ItemKind.literals, "folder"]),
  latest: Schema.String,
  link: Schema.String,
  name: Schema.String,
  sha256: Sha256,
  size: Schema.Int,
  url: Schema.NullOr(Schema.String),
  version: Schema.Int,
});

export const Put = Schema.Struct({
  ...Described.fields,
  outcome: Schema.String,
  previous: Schema.NullOr(
    Schema.Struct({ createdAt: Schema.Int, from: Schema.String })
  ),
});

export const Reported = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.Struct({ code: Schema.String, message: Schema.String }),
  })
);

export const write = Effect.fnUntraced(function* write(
  name: string,
  contents: string | Uint8Array
) {
  const fs = yield* FileSystem.FileSystem;
  const bench = yield* Bench;
  const bytes = Buffer.from(contents);
  yield* fs.writeFile(bench.file(name), bytes);

  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
});

export const read = Effect.fnUntraced(function* read(name: string) {
  const fs = yield* FileSystem.FileSystem;
  const bench = yield* Bench;

  return yield* fs.readFileString(bench.file(name));
});

export const hashOf = Effect.fnUntraced(function* hashOf(name: string) {
  const fs = yield* FileSystem.FileSystem;
  const bench = yield* Bench;
  const bytes = yield* fs.readFile(bench.file(name));

  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
});

export const rename = Effect.fnUntraced(function* rename(
  id: string,
  name: string
) {
  const { url } = yield* Bench;

  yield* Carryall.pipe(
    Effect.flatMap(({ items }) =>
      items.update({
        params: { id: ItemId.make(id) },
        payload: { alias: Alias.make(name) },
      })
    ),
    Effect.provide(Carryall.layer(url).pipe(Layer.provide(BunHttpClient.layer)))
  );
});

export const reportedBy = Effect.fnUntraced(function* reportedBy(
  args: readonly string[],
  options?: RunOptions
) {
  const { run } = yield* Bench;
  const { code, stderr, stdout } = yield* run([...args, "--json"], options);
  const { error } = yield* Schema.decodeEffect(Reported)(stderr);

  return { code, error, stdout };
});
