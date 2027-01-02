import {
  Clock,
  Console,
  Effect,
  FileSystem,
  Path,
  Schema,
  Stream,
} from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcess } from "effect/process";

import {
  CannotStart,
  folder,
  loopback,
  runDev,
  tryLock,
} from "../../server/dev/main.ts";
import { Emulator } from "./dev.ts";

const packageName = "dev.kabilan.carryall.dev";

const previewPackage = "dev.kabilan.carryall.preview";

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
    android: {
      total,
      janky,
      percent,
      p50Ms: metric(
        graphics,
        /^\s*50th percentile:[ \t]*(?<value>\d+)[ \t]*ms\s*$/mu
      ),
      p90Ms: metric(
        graphics,
        /^\s*90th percentile:[ \t]*(?<value>\d+)[ \t]*ms\s*$/mu
      ),
      p95Ms: metric(
        graphics,
        /^\s*95th percentile:[ \t]*(?<value>\d+)[ \t]*ms\s*$/mu
      ),
      p99Ms: metric(
        graphics,
        /^\s*99th percentile:[ \t]*(?<value>\d+)[ \t]*ms\s*$/mu
      ),
    },
    memory: {
      pssKiB: metric(memory, /\bTOTAL PSS:[^\S\r\n]*(?<value>\d+)(?:\s|$)/u),
      rssKiB: metric(memory, /\bTOTAL RSS:[^\S\r\n]*(?<value>\d+)(?:\s|$)/u),
    },
  };
};

const Pid = Schema.Int.check(Schema.isGreaterThan(0));

const Android = Schema.fromJsonString(
  Schema.Struct({
    serial: Emulator,
    api: Schema.String,
    pid: Pid,
  })
);

const Server = Schema.fromJsonString(
  Schema.Struct({
    serverPort: Schema.Int.check(
      Schema.isBetween({ minimum: 1024, maximum: 65_535 })
    ),
    pid: Pid,
  })
);

const sessionMessage =
  "Start dev:android --emulator with this checkout and the matching emulator serial.";

export const session = Effect.fnUntraced(
  function* session(directory: string, serial: string) {
    const fs = yield* FileSystem.FileSystem;

    for (const name of [
      "android.json",
      "running.json",
      "android.lock",
      "server.lock",
    ]) {
      const file = `${directory}/${name}`;

      if ((yield* fs.realPath(file)) !== file) {
        return yield* new CannotStart({ message: sessionMessage });
      }
    }

    const android = yield* Schema.decodeEffect(Android)(
      yield* fs.readFileString(`${directory}/android.json`)
    );

    const server = yield* Schema.decodeEffect(Server)(
      yield* fs.readFileString(`${directory}/running.json`)
    );

    if (
      android.serial !== serial ||
      android.api !== `http://${loopback}:${server.serverPort}` ||
      !(yield* fs.exists(`/proc/${android.pid}`)) ||
      !(yield* fs.exists(`/proc/${server.pid}`)) ||
      (yield* tryLock(`${directory}/android.lock`)) ||
      (yield* tryLock(`${directory}/server.lock`))
    ) {
      return yield* new CannotStart({ message: sessionMessage });
    }

    return android;
  },
  Effect.scoped,
  Effect.mapError(
    (cause) => new CannotStart({ cause, message: sessionMessage })
  )
);

const processId = (
  text: string,
  service: "gfxinfo" | "meminfo",
  expected: string
) => {
  const headers = [
    ...text.matchAll(
      /(?<kind>Graphics info for|MEMINFO in) pid (?<pid>[1-9]\d*) \[(?<name>[^\]]+)\]/gu
    ),
  ];

  const app = headers[0]?.groups;
  const kind = service === "gfxinfo" ? "Graphics info for" : "MEMINFO in";

  return headers.length === 1 && app?.name === expected && app.kind === kind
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

    const pid = processId(text, service, packageName);

    if ((yield* child.exitCode) !== 0 || pid === undefined) {
      return yield* new CannotStart({
        message: `Failed to collect ${service}. Check the running Carryall Dev process.`,
      });
    }

    yield* fs.writeFileString(`${directory}/${service}.txt`, text);

    return pid;
  },
  Effect.scoped,
  Effect.timeout("15 seconds")
);

export const analyze = Effect.fnUntraced(function* analyze(
  directory: string,
  preview?: boolean
) {
  const fs = yield* FileSystem.FileSystem;
  const graphics = yield* fs.readFileString(`${directory}/gfxinfo.txt`);
  const memory = yield* fs.readFileString(`${directory}/meminfo.txt`);

  const expected = preview === true ? previewPackage : packageName;
  const appPid = processId(graphics, "gfxinfo", expected);

  if (
    appPid === undefined ||
    processId(memory, "meminfo", expected) !== appPid
  ) {
    return yield* new CannotStart({
      message: `Both dumps must identify the same ${expected} process.`,
    });
  }

  if ((graphics.match(/---PROFILEDATA---/gu)?.length ?? 0) % 2 !== 0) {
    return yield* new CannotStart({
      message: "Incomplete gfxinfo frame block. Repeat the capture.",
    });
  }

  return JSON.stringify({ appPid, ...summarize(graphics, memory) }, null, 2);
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

      const path = yield* Path.Path;
      const staging = yield* fs.makeTempDirectoryScoped({ directory: folder });

      const directory = yield* fs.makeTempDirectory({
        directory: staging,
        prefix: `${action}-${at}-`,
      });

      const appPid = yield* dump(
        directory,
        serial,
        "gfxinfo",
        action === "reset" ? "reset" : "framestats"
      );

      let summary: string | undefined;

      if (action === "capture") {
        yield* dump(directory, serial, "meminfo");
        summary = yield* analyze(directory);
        yield* fs.writeFileString(`${directory}/summary.json`, summary);
      }

      yield* fs.writeFileString(
        `${directory}/session.json`,
        JSON.stringify({ ...android, packageName, at, appPid })
      );

      const published = path.join(folder, path.basename(directory));
      yield* fs.rename(directory, published);
      yield* Console.log(published);

      if (summary !== undefined) {
        yield* Console.log(summary);
      }
    }, Effect.scoped)
  );

const performance = Command.make("performance").pipe(
  Command.withSubcommands([
    collect("reset"),
    collect("capture"),
    Command.make(
      "analyze",
      {
        directory: Argument.String("directory"),
        preview: Flag.Boolean("preview").pipe(
          Flag.withDescription("Read dumps from Carryall Preview"),
          Flag.withDefault(false)
        ),
      },
      ({ directory, preview }) =>
        analyze(directory, preview).pipe(
          Effect.flatMap((json) => Console.log(json))
        )
    ),
  ])
);

if (import.meta.main) {
  runDev(Command.run(performance, { version: "dev" }));
}
