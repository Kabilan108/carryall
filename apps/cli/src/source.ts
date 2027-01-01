import {
  Config,
  Effect,
  FileSystem,
  Option,
  Path,
  Stdio,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Problem } from "./problem.ts";

export interface Source {
  readonly path: string;
  readonly size: number;
  readonly fileName: string;
  readonly kind: "file" | "text";
  readonly folder: boolean;
  readonly fingerprint: string | null;
}

const temporaryFile = Effect.gen(function* temporaryFile() {
  const fs = yield* FileSystem.FileSystem;

  const directory = yield* Config.String("TMPDIR").pipe(
    Config.withDefault("/var/tmp")
  );

  return yield* fs.makeTempFileScoped({ directory, prefix: "carry-" });
});

const packingFailed = (name: string) =>
  new Problem({
    code: "PackingFailed",
    message: `Couldn't pack ${name}. Some files may be unreadable.`,
  });

const sizeOf = Effect.fnUntraced(function* sizeOf(path: string) {
  const fs = yield* FileSystem.FileSystem;

  return Number((yield* fs.stat(path)).size);
});

const readStdin = Effect.fn("readStdin")(function* readStdin() {
  const fs = yield* FileSystem.FileSystem;
  const { stdin } = yield* Stdio.Stdio;
  const path = yield* temporaryFile;
  yield* Stream.run(stdin, fs.sink(path));

  return {
    fileName: "stdin.txt",
    fingerprint: null,
    folder: false,
    kind: "text",
    path,
    size: yield* sizeOf(path),
  } satisfies Source;
});

const packFolder = Effect.fn("packFolder")(function* packFolder(
  folder: string
) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const path = yield* temporaryFile;
  const name = paths.basename(folder);

  const tar = yield* spawner.spawn(
    ChildProcess.make("tar", ["-c", "-C", paths.dirname(folder), "--", name], {
      stderr: "ignore",
      stdin: "ignore",
    })
  );

  const contents = yield* Stream.toReadableStreamEffect(
    tar.stdout.pipe(Stream.map((bytes) => new Uint8Array(bytes)))
  );

  yield* Stream.fromReadableStream({
    evaluate: () => contents.pipeThrough(new CompressionStream("zstd")),
    onError: () => packingFailed(name),
  }).pipe(Stream.run(fs.sink(path)));

  if ((yield* tar.exitCode) !== ChildProcessSpawner.ExitCode(0)) {
    return yield* packingFailed(name);
  }

  return {
    fileName: `${name}.tar.zst`,
    fingerprint: null,
    folder: true,
    kind: "file",
    path,
    size: yield* sizeOf(path),
  } satisfies Source;
});

export const openSource = Effect.fn("openSource")(function* openSource(
  given: string
) {
  if (given === "-") {
    return yield* readStdin();
  }

  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const path = yield* fs.realPath(given);
  const info = yield* fs.stat(path);

  if (info.type === "Directory") {
    return yield* packFolder(path);
  }

  if (info.type !== "File") {
    return yield* new Problem({
      code: "NotAFile",
      message: `${given} is not a file or folder.`,
    });
  }

  return {
    fileName: paths.basename(paths.resolve(given)),
    fingerprint: [
      path,
      info.size,
      Option.getOrUndefined(info.mtime)?.getTime(),
      Option.getOrUndefined(info.ino),
    ].join("\n"),
    folder: false,
    kind: "file",
    path,
    size: Number(info.size),
  } satisfies Source;
});
