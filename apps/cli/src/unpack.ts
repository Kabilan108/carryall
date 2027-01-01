import type { PlatformError } from "effect";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Problem } from "./problem.ts";

const ownerOnly = 0o700;

const fileTypeUnit = 0o1_0000;

const makeRemovable = (
  folder: string
): Effect.Effect<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* makeFolderRemovable() {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    yield* fs.chmod(folder, ownerOnly);

    for (const { name, type } of yield* fs.readDirectoryEntries(folder)) {
      if (type === "Directory") {
        yield* makeRemovable(paths.join(folder, name));
      }
    }
  });

const temporaryFolder = Effect.fnUntraced(function* temporaryFolder(
  directory: string
) {
  const fs = yield* FileSystem.FileSystem;

  return yield* Effect.acquireRelease(
    fs.makeTempDirectory({ directory, prefix: ".carry-" }),
    (folder) =>
      makeRemovable(folder).pipe(
        Effect.ignore,
        Effect.andThen(fs.remove(folder, { recursive: true })),
        Effect.orDie
      )
  );
});

export const unpackFolder = Effect.fn("unpackFolder")(function* unpackFolder(
  archive: string,
  beside: string
) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const temporary = yield* temporaryFolder(beside);

  const exitCode = yield* spawner.exitCode(
    ChildProcess.make(
      "tar",
      [
        "--extract",
        "--zstd",
        "--no-same-owner",
        "--no-same-permissions",
        `--file=${archive}`,
        `--directory=${temporary}`,
      ],
      {
        env: { TAR_OPTIONS: undefined },
        extendEnv: true,
        stderr: "ignore",
        stdin: "ignore",
        stdout: "ignore",
      }
    )
  );

  if (exitCode !== ChildProcessSpawner.ExitCode(0)) {
    return yield* new Problem({
      code: "UnpackingFailed",
      message:
        "Couldn't unpack the folder, so nothing was saved. Check free space, or use --no-extract to save the archive.",
    });
  }

  const [folder, ...others] = yield* fs.readDirectoryEntries(temporary);

  if (folder?.type !== "Directory" || others.length > 0) {
    return yield* new Problem({
      code: "NotOneFolder",
      message:
        "The archive doesn't hold exactly one folder, so nothing was saved. Use --no-extract to save the archive.",
    });
  }

  const unpacked = paths.join(temporary, folder.name);

  const moveTo = Effect.fnUntraced(function* moveTo(target: string) {
    const { mode } = yield* fs.stat(unpacked);
    yield* fs.chmod(unpacked, ownerOnly);
    yield* fs.rename(unpacked, target);
    yield* fs.chmod(target, mode % fileTypeUnit);
  }, Effect.uninterruptible);

  return { moveTo };
});
