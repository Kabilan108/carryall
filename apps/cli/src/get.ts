import { NotFound } from "@carryall/contracts/errors";
import { filePath } from "@carryall/contracts/routes";
import { Effect, FileSystem, Option, Path, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { locate, locateOne } from "./locate.ts";
import { describe, nameAndSize, print, progressLine } from "./output.ts";
import { Problem } from "./problem.ts";
import { serverUrl } from "./server.ts";

export interface GetOptions {
  readonly reference: string;
  readonly to: Option.Option<string>;
  readonly version: Option.Option<number>;
  readonly force: boolean;
}

const safeName = (fileName: string): string => {
  const name = fileName.replaceAll(/[/\\\p{Cc}]/gu, "_");

  return /^\.{0,2}$/u.test(name) ? "download" : name;
};

const chooseTarget = Effect.fnUntraced(function* chooseTarget(
  to: Option.Option<string>,
  fileName: string
) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const wanted = paths.resolve(Option.getOrElse(to, () => "."));

  const isFolder = yield* fs.stat(wanted).pipe(
    Effect.map(({ type }) => type === "Directory"),
    Effect.orElseSucceed(() => false)
  );

  return isFolder ? paths.join(wanted, safeName(fileName)) : wanted;
});

const alreadyExists = (target: string) =>
  new Problem({
    code: "AlreadyExists",
    message: `${target} already exists. Use --force to replace it.`,
  });

export const get = Effect.fn("get")(function* get(options: GetOptions) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const client = yield* HttpClient.HttpClient;

  const { item, version } = Option.isNone(options.version)
    ? (yield* locate(options.reference)).found
    : yield* locateOne(options.reference, options.version);

  const target = yield* chooseTarget(options.to, version.fileName);

  if (!options.force && (yield* fs.exists(target))) {
    return yield* alreadyExists(target);
  }

  const partial = yield* fs.makeTempFileScoped({
    directory: paths.dirname(target),
    prefix: ".carry-",
  });

  const response = yield* client.get(
    `${yield* serverUrl}${filePath(version.sha256, version.fileName)}`
  );

  if (response.status === 404) {
    return yield* new NotFound({ what: options.reference });
  }

  const { stream } = yield* HttpClientResponse.filterStatusOk(response);
  const showProgress = yield* progressLine;
  const hasher = new Bun.CryptoHasher("sha256");
  let received = 0;

  yield* stream.pipe(
    Stream.tap((bytes) =>
      Effect.sync(() => {
        hasher.update(bytes);
        received += bytes.length;
        showProgress(received, version.size);
      })
    ),
    Stream.run(fs.sink(partial))
  );

  if (hasher.digest("hex") !== version.sha256) {
    return yield* new Problem({
      code: "Corrupted",
      message: `${version.fileName} arrived damaged, so it was not saved. Try again.`,
    });
  }

  if (!options.force) {
    yield* fs
      .writeFile(target, new Uint8Array(), { flag: "wx" })
      .pipe(
        Effect.catchReason("PlatformError", "AlreadyExists", () =>
          Effect.fail(alreadyExists(target))
        )
      );
  }

  yield* fs.rename(partial, target);
  const described = yield* describe(item, version);

  return yield* print(
    { ...described, path: target },
    `${nameAndSize(described)}\n${target}`
  );
}, Effect.scoped);
