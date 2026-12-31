import { Sha256 } from "@carryall/contracts/domain";
import { Effect, FileSystem, Stream } from "effect";

const readBytes = 1024 * 1024;

export const hashFile = Effect.fn("hashFile")(function* hashFile(path: string) {
  const fs = yield* FileSystem.FileSystem;
  const hasher = new Bun.CryptoHasher("sha256");

  yield* fs.stream(path, { chunkSize: readBytes }).pipe(
    Stream.runForEach((bytes) =>
      Effect.sync(() => {
        hasher.update(bytes);
      })
    )
  );

  return Sha256.make(hasher.digest("hex"));
});
