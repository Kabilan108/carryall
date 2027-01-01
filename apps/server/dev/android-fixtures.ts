import { Clock, Console, Effect, FileSystem, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { Blobs } from "../src/blobs.ts";
import { Database } from "../src/database.ts";
import { Items } from "../src/items.ts";
import { Uploads } from "../src/uploads.ts";
import { newItem, settingsFor } from "../test/harness.ts";
import { CannotStart, folder, runDev, tryLock } from "./main.ts";
import { samples } from "./samples.ts";

const count = 1000;

const source = "carryall-512MiB.bin";

const media = new Set([
  "image/jpeg",
  "image/png",
  "audio/mp4",
  "video/mp4",
  "application/pdf",
  "text/csv",
]);

const gallery = Effect.fnUntraced(function* gallery(data: string) {
  const now = yield* Clock.currentTimeMillis;

  const files = (yield* samples)
    .toReversed()
    .flatMap(({ contents, addedBy, device }) =>
      "bytes" in contents &&
      (media.has(contents.mediaType) || contents.fileName.endsWith(".md"))
        ? [{ ...contents, addedBy, device }]
        : []
    );

  const layer = Uploads.layer.pipe(
    Layer.provide(Items.layer),
    Layer.provide(Blobs.layer),
    Layer.provide([Database, SecureRandom.layerWebCrypto]),
    Layer.provide(settingsFor(data))
  );

  yield* Effect.gen(function* fill() {
    const uploads = yield* Uploads;

    for (let index = count - 1; index >= 0; index -= 1) {
      const file = files[index % files.length];

      if (file === undefined) {
        return yield* new CannotStart({ message: "Missing gallery samples." });
      }

      yield* TestClock.setTime(now - index * 12 * 60_000);

      const { id } = yield* uploads.create(
        {
          addedBy: file.addedBy,
          fileName: `${String(index).padStart(4, "0")}-${file.fileName}`,
          kept: index % 5 === 0,
          kind: "file",
          mediaType: file.mediaType,
          size: file.bytes.length,
          target: newItem,
        },
        file.device
      );

      yield* uploads.append(
        id,
        0,
        new Request("http://localhost", {
          body: new Blob([file.bytes]),
          method: "POST",
        })
      );
      yield* uploads.finish(id, null);
    }

    return yield* Effect.void;
  }).pipe(Effect.provide([layer, TestClock.layer()]));
});

export const prepare = Effect.fnUntraced(function* prepare(directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const data = `${directory}/server`;
  yield* fs.makeDirectory(directory, { recursive: true });

  if (
    (yield* fs.realPath(directory)) !== directory ||
    !(yield* tryLock(`${directory}/server.lock`)) ||
    (yield* fs.exists(data))
  ) {
    return yield* new CannotStart({
      message:
        "Use a fresh worktree with no running server or existing .data/server.",
    });
  }

  const staging = yield* fs.makeTempDirectoryScoped({ directory });
  const path = `${staging}/server`;
  yield* gallery(path);
  yield* fs.writeFileString(`${path}/${source}`, "", { flag: "wx" });
  yield* fs.truncate(`${path}/${source}`, 512 * 1024 * 1024);
  yield* fs.rename(path, data);

  return `${data}/${source}`;
}, Effect.scoped);

if (import.meta.main) {
  runDev(
    prepare(folder).pipe(
      Effect.flatMap((path) =>
        Console.log(`${count} gallery items. Share source: ${path}`)
      )
    )
  );
}
