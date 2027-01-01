import { Clock, Console, Effect, FileSystem, Schema, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcess } from "effect/process";

import {
  CannotStart,
  folder,
  loopback,
  runDev,
} from "../../server/dev/main.ts";
import { Emulator } from "./dev.ts";

const packageName = "dev.kabilan.carryall.dev";

const decimal = Schema.is(Schema.String.check(Schema.isPattern(/^\d+$/u)));

const timestamp = (value: string | undefined) => {
  if (!decimal(value)) {
    return null;
  }

  const ns = BigInt(value);

  return ns > 0n && ns < 9_223_372_036_854_775_807n ? ns : null;
};

const frames = (text: string) => {
  const durations: number[] = [];
  let skipped = 0;

  for (const block of text.matchAll(
    /---PROFILEDATA---(?<data>[\s\S]*?)---PROFILEDATA---/gu
  )) {
    const [header, ...rows] = block.groups?.data?.trim().split(/\r?\n/u) ?? [];
    const columns = header?.split(",").map((column) => column.trim()) ?? [];
    const flags = columns.indexOf("Flags");
    const start = columns.indexOf("IntendedVsync");
    const end = columns.indexOf("FrameCompleted");

    for (const row of rows) {
      const cells = row.split(",").map((value) => value.trim());
      const from = timestamp(cells[start]);
      const to = timestamp(cells[end]);

      if (cells[flags] === "0" && from !== null && to !== null && to > from) {
        durations.push(Number(to - from) / 1_000_000);
      } else {
        skipped += 1;
      }
    }
  }

  durations.sort((a, b) => a - b);

  const percentile = (p: number) =>
    durations[Math.ceil(p * durations.length) - 1] ?? null;

  return {
    count: durations.length,
    skipped,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
  };
};

const metric = (text: string, pattern: RegExp) => {
  const value = pattern.exec(text)?.groups?.value;

  return decimal(value) && Number.isSafeInteger(Number(value))
    ? Number(value)
    : null;
};

export const summarize = (graphics: string, memory: string) => {
  const total = metric(
    graphics,
    /^\s*Total frames rendered:[^\S\r\n]*(?<value>\d+)\s*$/mu
  );

  const janky = metric(
    graphics,
    /^\s*Janky frames:[^\S\r\n]*(?<value>\d+)(?:\s|$)/mu
  );

  const percent =
    total !== null && total > 0 && janky !== null && janky <= total
      ? (100 * janky) / total
      : null;

  return {
    frames: frames(graphics),
    android: { total, janky, percent },
    memory: {
      pssKiB: metric(memory, /\bTOTAL PSS:[^\S\r\n]*(?<value>\d+)(?:\s|$)/u),
      rssKiB: metric(memory, /\bTOTAL RSS:[^\S\r\n]*(?<value>\d+)(?:\s|$)/u),
    },
  };
};

const Android = Schema.fromJsonString(
  Schema.Struct({
    serial: Emulator,
    api: Schema.String,
    pid: Schema.Int,
  })
);

const Server = Schema.fromJsonString(
  Schema.Struct({
    serverPort: Schema.Int.check(
      Schema.isBetween({ minimum: 1024, maximum: 65_535 })
    ),
    pid: Schema.Int,
  })
);

export const session = Effect.fnUntraced(function* session(
  directory: string,
  serial: string
) {
  const fs = yield* FileSystem.FileSystem;

  const android = yield* Schema.decodeEffect(Android)(
    yield* fs.readFileString(`${directory}/android.json`)
  );

  const server = yield* Schema.decodeEffect(Server)(
    yield* fs.readFileString(`${directory}/running.json`)
  );

  if (
    (yield* fs.realPath(directory)) !== directory ||
    android.serial !== serial ||
    android.api !== `http://${loopback}:${server.serverPort}` ||
    !(yield* fs.exists(`/proc/${android.pid}`)) ||
    !(yield* fs.exists(`/proc/${server.pid}`))
  ) {
    return yield* new CannotStart({
      message: "Check the emulator and this checkout's dev:android session.",
    });
  }

  return android;
});

export const devPid = (text: string) => {
  const headers = [
    ...text.matchAll(
      /(?:Graphics info for|MEMINFO in) pid (?<pid>\d+) \[(?<name>[^\]]+)\]/gu
    ),
  ];

  const app = headers[0]?.groups;

  return headers.length === 1 && app?.name === packageName
    ? app.pid
    : undefined;
};

const dump = Effect.fnUntraced(
  function* dump(
    directory: string,
    serial: string,
    service: "gfxinfo" | "meminfo",
    ...args: string[]
  ) {
    const fs = yield* FileSystem.FileSystem;

    const child = yield* ChildProcess.make(
      "adb",
      ["-s", serial, "shell", "dumpsys", service, packageName, ...args],
      { stderr: "inherit" }
    );

    const text = (yield* child.stdout.pipe(
      Stream.decodeText(),
      Stream.runCollect
    )).join("");

    yield* fs.writeFileString(`${directory}/${service}.txt`, text);

    const pid = devPid(text);

    if ((yield* child.exitCode) !== 0 || pid === undefined) {
      return yield* new CannotStart({
        message: `Check ${service}.txt and the running Carryall Dev process.`,
      });
    }

    return pid;
  },
  Effect.scoped,
  Effect.timeout("15 seconds")
);

const analyze = Effect.fnUntraced(function* analyze(directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const graphics = yield* fs.readFileString(`${directory}/gfxinfo.txt`);
  const memory = yield* fs.readFileString(`${directory}/meminfo.txt`);

  return JSON.stringify(summarize(graphics, memory), null, 2);
});

const emulator = Flag.String("emulator").pipe(Flag.withSchema(Emulator));

const collect = (action: "reset" | "capture") =>
  Command.make(
    action,
    { emulator },
    Effect.fnUntraced(function* record({ emulator: serial }) {
      const fs = yield* FileSystem.FileSystem;
      const android = yield* session(folder, serial);
      const at = yield* Clock.currentTimeMillis;

      const directory = yield* fs.makeTempDirectory({
        directory: folder,
        prefix: `${action}-${at}-`,
      });

      yield* Console.log(directory);
      yield* fs.writeFileString(
        `${directory}/session.json`,
        JSON.stringify({ ...android, packageName, at })
      );

      if (action === "reset") {
        yield* dump(directory, serial, "gfxinfo", "reset");

        return yield* Effect.void;
      }

      const pid = yield* dump(directory, serial, "gfxinfo", "framestats");

      if ((yield* dump(directory, serial, "meminfo")) !== pid) {
        return yield* new CannotStart({
          message: "Process changed during capture. Repeat the drill.",
        });
      }

      const summary = yield* analyze(directory);
      yield* fs.writeFileString(`${directory}/summary.json`, summary);

      return yield* Console.log(summary);
    })
  );

const performance = Command.make("performance").pipe(
  Command.withSubcommands([
    collect("reset"),
    collect("capture"),
    Command.make(
      "analyze",
      { directory: Argument.String("directory") },
      ({ directory }) =>
        analyze(directory).pipe(Effect.flatMap((json) => Console.log(json)))
    ),
  ])
);

if (import.meta.main) {
  runDev(Command.run(performance, { version: "dev" }));
}
