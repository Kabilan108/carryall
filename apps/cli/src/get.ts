import { NotFound } from "@carryall/contracts/errors";
import { filePath } from "@carryall/contracts/routes";
import { Effect, FileSystem, Option, Path, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { locateFile } from "./locate.ts";
import {
  describe,
  nameAndSize,
  print,
  printable,
  progressLine,
} from "./output.ts";
import { Problem } from "./problem.ts";
import { serverUrl } from "./server.ts";
import { unpackFolder } from "./unpack.ts";

export interface GetOptions {
  readonly reference: string;
  readonly to: Option.Option<string>;
  readonly version: Option.Option<number>;
  readonly force: boolean;
  readonly noExtract: boolean;
}

const safeName = (fileName: string): string => {
  const name = fileName.replaceAll(/[/\\\p{Cc}]/gu, "_");

  return /^\.{0,2}$/u.test(name) ? "download" : name;
};

const chooseTarget = Effect.fnUntraced(function* chooseTarget(
  to: Option.Option<string>,
  name: string,
  extracting: boolean
) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const given = Option.getOrElse(to, () => ".");
  const wanted = paths.resolve(given);

  const isFolder = yield* fs.stat(wanted).pipe(
    Effect.map(({ type }) => type === "Directory"),
    Effect.orElseSucceed(() => false)
  );

  if (!isFolder && !extracting && given.endsWith("/")) {
    return yield* new Problem({
      code: "NotAFolder",
      message: `There is no folder at ${given}.`,
    });
  }

  return isFolder ? paths.join(wanted, safeName(name)) : wanted;
});

const alreadyExists = (target: string) =>
  new Problem({
    code: "AlreadyExists",
    message: `${target} already exists. Use --force to replace it.`,
  });

const folderInTheWay = (target: string) =>
  new Problem({
    code: "AlreadyExists",
    message: `${target} already exists. Move it, or choose another path with --to.`,
  });

export const get = Effect.fn("get")(function* get(options: GetOptions) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const client = yield* HttpClient.HttpClient;

  const { item, linkName, version } = yield* locateFile(
    options.reference,
    options.version,
    !options.noExtract
  );

  const extracting = version.folder && !options.noExtract;
  const name = linkName ?? version.fileName;

  const target = yield* chooseTarget(
    options.to,
    extracting ? name.replace(/\.tar\.zst$/u, "") : name,
    extracting
  );

  const refuseExisting = fs.exists(target).pipe(
    Effect.filterOrFail(
      (exists) => !exists,
      () => (extracting ? folderInTheWay(target) : alreadyExists(target))
    )
  );

  if (extracting || !options.force) {
    yield* refuseExisting;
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

  if (extracting) {
    const unpacked = yield* unpackFolder(partial, paths.dirname(target));
    yield* refuseExisting;
    yield* unpacked.moveTo(target);
  } else {
    yield* options.force
      ? fs.rename(partial, target)
      : fs
          .link(partial, target)
          .pipe(
            Effect.catchReason("PlatformError", "AlreadyExists", () =>
              Effect.fail(alreadyExists(target))
            )
          );
  }

  const described = yield* describe(item, version);

  return yield* print(
    { ...described, path: target },
    `${nameAndSize(described)}\n${printable(target)}`
  );
}, Effect.scoped);
