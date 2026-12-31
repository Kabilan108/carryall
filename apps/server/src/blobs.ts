// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's FileSystem has no free-space call
import { statfs } from "node:fs/promises";

import { Sha256 } from "@carryall/contracts/domain";
import type { UploadId } from "@carryall/contracts/domain";
import { Context, Effect, FileSystem, Layer, Path } from "effect";

import { Settings } from "./settings.ts";

const readBytes = 4 * 1024 * 1024;

const hashFile = Effect.fnUntraced(function* hashFile(file: FileSystem.File) {
  const hasher = new Bun.CryptoHasher("sha256");
  const buffer = new Uint8Array(readBytes);
  let count = yield* file.read(buffer);

  while (count > 0) {
    hasher.update(buffer.subarray(0, count));
    count = yield* file.read(buffer);
  }

  return Sha256.make(hasher.digest("hex"));
});

const make = Effect.gen(function* make() {
  const { data } = yield* Settings;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const blobs = path.join(data, "blobs");
  const uploads = path.join(data, "uploads");

  const blobPath = (sha256: string) =>
    path.join(blobs, sha256.slice(0, 2), sha256);

  const uploadPath = (id: UploadId) => path.join(uploads, id);

  yield* fs.makeDirectory(blobs, { recursive: true });
  yield* fs.makeDirectory(uploads, { recursive: true });

  const syncFolder = (folder: string) =>
    fs.open(folder).pipe(
      Effect.flatMap((file) => file.sync),
      Effect.scoped
    );

  const freeBytes = Effect.promise(() => statfs(data)).pipe(
    Effect.map(({ bavail, bsize }) => bavail * bsize)
  );

  const seal = Effect.fn("Blobs.seal")(
    function* seal(id: UploadId) {
      const file = yield* fs.open(uploadPath(id), { flag: "r+" });

      const [sha256] = yield* Effect.all([hashFile(file), file.sync], {
        concurrency: 2,
      });

      return sha256;
    },
    Effect.scoped,
    Effect.orDie
  );

  const place = Effect.fn("Blobs.place")(function* place(
    id: UploadId,
    sha256: Sha256
  ) {
    const target = blobPath(sha256);

    if (yield* fs.exists(target)) {
      return;
    }

    const folder = path.dirname(target);
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.link(uploadPath(id), target);
    yield* syncFolder(folder);
    yield* syncFolder(blobs);
  }, Effect.orDie);

  const removeUpload = Effect.fn("Blobs.removeUpload")((id: UploadId) =>
    fs.remove(uploadPath(id), { force: true }).pipe(Effect.orDie)
  );

  const remove = Effect.fn("Blobs.remove")(function* remove(sha256: string) {
    yield* fs.remove(blobPath(sha256), { force: true });

    yield* fs.remove(path.join(data, "derived", sha256), {
      force: true,
      recursive: true,
    });
  }, Effect.orDie);

  const stored = Effect.gen(function* stored() {
    const names: string[] = [];

    for (const folder of yield* fs.readDirectory(blobs)) {
      names.push(...(yield* fs.readDirectory(path.join(blobs, folder))));
    }

    return names;
  }).pipe(Effect.orDie);

  return {
    blobPath,
    freeBytes,
    place,
    remove,
    removeUpload,
    seal,
    stored,
    uploadPath,
    uploads,
  };
});

export class Blobs extends Context.Service<
  Blobs,
  Effect.Success<typeof make>
>()("@carryall/server/blobs") {
  static readonly layer = Layer.effect(Blobs, make);
}
