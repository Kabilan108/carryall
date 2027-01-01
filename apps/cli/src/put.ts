import { Carryall } from "@carryall/client/api";
import type { SendRange } from "@carryall/client/uploader";
import { TransferFailed, upload } from "@carryall/client/uploader";
import { newestFirst, newestVersion } from "@carryall/client/view/files";
import type { Alias, UploadId } from "@carryall/contracts/domain";
import { UploadTarget } from "@carryall/contracts/domain";
import { HashMismatch } from "@carryall/contracts/errors";
import { writeHeader } from "@carryall/contracts/routes";
import { Config, Effect, Fiber, Option } from "effect";
import { HttpBody, HttpClient, HttpClientRequest } from "effect/http";

import { hashFile } from "./hash.ts";
import { describe, nameAndSize, print, progressLine } from "./output.ts";
import { Problem } from "./problem.ts";
import { nothingSaved, savedUpload } from "./saved-uploads.ts";
import { serverUrl } from "./server.ts";
import { openSource } from "./source.ts";

const [NewItem, , AliasTarget] = UploadTarget.members;

const setting = (name: string) =>
  Config.String(name).pipe(Config.withDefault(""));

const addedBy = Config.all([
  setting("AI_AGENT"),
  setting("CLAUDECODE"),
  setting("CODEX_THREAD_ID"),
  setting("T3CODE_THREAD_ID"),
  Config.map(setting("CARRYALL_AGENT"), (value) => (value === "1" ? "1" : "")),
]).pipe(
  Config.map((values) =>
    values.some((value) => value !== "") ? "agent" : "you"
  )
);

const sender = Effect.fnUntraced(function* sender(path: string) {
  const base = yield* serverUrl;
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const file = Bun.file(path);

  const send: SendRange = ({ end, path: contentPath, start }) =>
    HttpClientRequest.patch(`${base}${contentPath}`).pipe(
      HttpClientRequest.setHeader(writeHeader, "1"),
      HttpClientRequest.setBody(
        HttpBody.raw(file.slice(start, end), {
          contentType: "application/octet-stream",
        })
      ),
      client.execute,
      Effect.asVoid,
      Effect.mapError(
        (cause) =>
          new TransferFailed(
            cause.response === undefined
              ? { cause }
              : { cause, status: cause.response.status }
          )
      )
    );

  return send;
});

export interface PutOptions {
  readonly source: string;
  readonly as: Option.Option<Alias>;
  readonly keep: boolean;
  readonly name: Option.Option<string>;
}

const putLink = Effect.fn("putLink")(function* putLink(options: PutOptions) {
  const { items } = yield* Carryall;

  if (Option.isSome(options.as) || Option.isSome(options.name)) {
    return yield* new Problem({
      code: "NotForLinks",
      message: "--as and --name don't work with web links.",
    });
  }

  const item = yield* items.addLink({
    payload: {
      addedBy: yield* addedBy,
      kept: options.keep,
      url: options.source,
    },
  });

  return { item, version: newestVersion(item) };
});

const putFile = Effect.fn("putFile")(function* putFile(options: PutOptions) {
  const source = yield* openSource(options.source);
  const fileName = Option.getOrElse(options.name, () => source.fileName);
  const { folder, size } = source;

  const target = Option.match(options.as, {
    onNone: () => NewItem.make({}),
    onSome: (alias) => AliasTarget.make({ alias }),
  });

  const payload = {
    addedBy: yield* addedBy,
    fileName,
    folder,
    kept: options.keep,
    kind: Option.isSome(options.name) ? "file" : source.kind,
    mediaType: Bun.file(fileName).type,
    size,
    target,
  } as const;

  const showProgress = yield* progressLine;
  const sendRange = yield* sender(source.path);
  const hash = yield* Effect.forkChild(hashFile(source.path));
  const contents = Effect.orDie(Fiber.join(hash));

  const saved =
    source.fingerprint === null
      ? nothingSaved
      : yield* savedUpload(
          [yield* serverUrl, source.fingerprint, JSON.stringify(payload)].join(
            "\n"
          )
        );

  const send = (resume: UploadId | null) =>
    upload({
      onProgress: (sent) => {
        showProgress(sent, size);
      },
      onStarted: saved.save,
      payload,
      resume,
      send: sendRange,
      sha256: contents,
    }).pipe(Effect.tapErrorTag("HashMismatch", () => saved.forget));

  const resume = Effect.fnUntraced(
    function* resume(id: UploadId) {
      const item = yield* send(id);

      return newestVersion(item).sha256 === (yield* contents) ? item : null;
    },
    Effect.catchTags({
      HashMismatch: () => Effect.succeed(null),
      NotFound: () => Effect.succeed(null),
    })
  );

  const resumed = saved.id === null ? null : yield* resume(saved.id);

  if (resumed === null) {
    yield* saved.forget;
  }

  const item = resumed ?? (yield* send(null));
  yield* saved.forget;
  const sha256 = yield* contents;

  const version = newestFirst(item).find(
    (one) => one.sha256 === sha256 && one.folder === folder
  );

  return version === undefined
    ? yield* new HashMismatch({
        actual: newestVersion(item).sha256,
        expected: sha256,
      })
    : { item, version };
});

export const put = Effect.fn("put")(function* put(options: PutOptions) {
  const { item, version } = yield* /^https?:\/\//iu.test(options.source)
    ? putLink(options)
    : Effect.scoped(putFile(options));

  const described = yield* describe(item, version);

  const lines = [
    nameAndSize(described),
    described.link,
    ...(described.alias === null ? [] : [described.latest]),
  ];

  yield* print(described, lines.join("\n"));
});
