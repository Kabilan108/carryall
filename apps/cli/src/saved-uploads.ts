import { UploadId } from "@carryall/contracts/domain";
import {
  Clock,
  Config,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
} from "effect";

const longestLife = Duration.toMillis("7 days");

const stateFolder = Config.String("XDG_STATE_HOME").pipe(
  Config.orElse(() =>
    Config.String("HOME").pipe(Config.map((home) => `${home}/.local/state`))
  )
);

const removeStale = Effect.fnUntraced(function* removeStale(folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const now = yield* Clock.currentTimeMillis;

  for (const name of yield* fs.readDirectory(folder)) {
    const path = paths.join(folder, name);
    const { mtime } = yield* fs.stat(path);

    if (Option.exists(mtime, (at) => now - at.getTime() > longestLife)) {
      yield* fs.remove(path, { force: true });
    }
  }
});

export const nothingSaved = {
  forget: Effect.void,
  id: null,
  save: (_id: UploadId) => Effect.void,
};

export const savedUpload = Effect.fn("savedUpload")(
  function* savedUpload(key: string) {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    const folder = paths.join(yield* stateFolder, "carryall", "uploads");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* removeStale(folder);

    const path = paths.join(
      folder,
      new Bun.CryptoHasher("sha256").update(key).digest("hex")
    );

    const saved = yield* Effect.option(fs.readFileString(path));

    return {
      forget: Effect.ignore(fs.remove(path, { force: true })),
      id: saved.pipe(
        Option.map((id) => UploadId.make(id)),
        Option.getOrNull
      ),
      save: (id: UploadId) => Effect.ignore(fs.writeFileString(path, id)),
    };
  },
  Effect.orElseSucceed(() => nothingSaved)
);
