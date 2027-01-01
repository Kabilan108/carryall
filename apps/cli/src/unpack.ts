import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Problem } from "./problem.ts";

const ownerOnly = 0o700;

const fileTypeUnit = 0o1_0000;

const silent = {
  stderr: "ignore",
  stdin: "ignore",
  stdout: "ignore",
} as const;

const temporaryFolder = Effect.fnUntraced(function* temporaryFolder(
  directory: string
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return yield* Effect.acquireRelease(
    fs.makeTempDirectory({ directory, prefix: ".carry-" }),
    (folder) =>
      spawner
        .exitCode(
          ChildProcess.make("chmod", ["-R", "u+rwx", "--", folder], silent)
        )
        .pipe(
          Effect.ignore,
          Effect.andThen(fs.remove(folder, { recursive: true })),
          Effect.orDie
        )
  );
});

export const unpackFolder = Effect.fn("unpackFolder")(function* unpackFolder(
  archive: string,
  target: string
) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const temporary = yield* temporaryFolder(paths.dirname(target));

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
        ...silent,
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
  const { mode } = yield* fs.stat(unpacked);

  return yield* Effect.gen(function* moveIntoPlace() {
    yield* fs.chmod(unpacked, ownerOnly);
    yield* fs.makeDirectory(target);

    yield* fs
      .rename(unpacked, target)
      .pipe(Effect.tapError(() => Effect.ignore(fs.remove(target))));

    yield* fs.chmod(target, mode % fileTypeUnit);
  }).pipe(Effect.uninterruptible);
});
