import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { Blobs } from "../src/blobs.ts";
import { Database } from "../src/database.ts";
import { Items } from "../src/items.ts";
import { Uploads } from "../src/uploads.ts";
import {
  bytes,
  newItem,
  settingsFor,
  temporaryFolder,
  TestPlatform,
} from "./harness.ts";

const driveBytes = 100;

const DriveWrittenToWhileMeasured = Layer.effect(
  Blobs,
  Effect.gen(function* make() {
    const fs = yield* FileSystem.FileSystem;
    const blobs = yield* Blobs;

    const freeBytes = Effect.gen(function* measure() {
      let used = 0;
      const files = yield* fs.readDirectory(blobs.uploads);

      for (const name of files) {
        used += Number((yield* fs.stat(`${blobs.uploads}/${name}`)).size);
      }

      for (const name of files) {
        yield* fs.writeFile(`${blobs.uploads}/${name}`, bytes("x".repeat(60)));
      }

      return driveBytes - used;
    }).pipe(Effect.orDie);

    return { ...blobs, freeBytes };
  })
).pipe(Layer.provide(Blobs.layer));

describe("the disk guard", () => {
  it.effect("doesn't count bytes twice when they land while it measures", () =>
    Effect.gen(function* test() {
      const layer = Uploads.layer.pipe(
        Layer.provide(Items.layer),
        Layer.provide(DriveWrittenToWhileMeasured),
        Layer.provide([Database, SecureRandom.layerWebCrypto]),
        Layer.provide(settingsFor(yield* temporaryFolder))
      );

      const failure = yield* Effect.gen(function* fill() {
        const uploads = yield* Uploads;

        const create = (size: number) =>
          uploads.create(
            {
              addedBy: "you",
              fileName: "a.bin",
              kept: false,
              kind: "file",
              mediaType: "",
              size,
              target: newItem,
            },
            "sietch"
          );

        yield* create(60);

        return yield* create(50).pipe(Effect.flip);
      }).pipe(Effect.provide(layer));

      assert.strictEqual(failure._tag, "DriveFull");
    }).pipe(Effect.provide(TestPlatform))
  );
});
