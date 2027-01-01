import { Carryall } from "@carryall/client/api";
import type { SendRange } from "@carryall/client/uploader";
import { TransferFailed, upload } from "@carryall/client/uploader";
import { dateName, dayOf } from "@carryall/client/view/days";
import { newestVersion } from "@carryall/client/view/files";
import type { UploadId } from "@carryall/contracts/domain";
import { Alias, Uploaded, UploadTarget } from "@carryall/contracts/domain";
import type { AliasTaken } from "@carryall/contracts/errors";
import { writeHeader } from "@carryall/contracts/routes";
import { Clock, Config, DateTime, Effect, Fiber, Option, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest } from "effect/http";

import { hashFile } from "./hash.ts";
import { locateItem } from "./locate.ts";
import {
  describe,
  nameAndSize,
  print,
  printable,
  progressLine,
} from "./output.ts";
import { Problem } from "./problem.ts";
import { nothingSaved, savedUpload } from "./saved-uploads.ts";
import { serverUrl } from "./server.ts";
import { openSource } from "./source.ts";

const [NewItem, ExistingItem, AliasTarget, NewAlias] = UploadTarget.members;

const isItemId = (given: string): boolean =>
  Schema.is(Schema.String.check(Schema.isGUID()))(given);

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

const counted = (contents: Blob, onProgress: (sent: number) => void) => {
  let sent = 0;

  return contents.stream().pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (bytes, controller) => {
        sent += bytes.length;
        onProgress(sent);
        controller.enqueue(bytes);
      },
    })
  );
};

const sender = Effect.fnUntraced(function* sender(path: string) {
  const base = yield* serverUrl;
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const file = Bun.file(path);

  const send: SendRange = ({ end, onProgress, path: contentPath, start }) =>
    HttpClientRequest.patch(`${base}${contentPath}`).pipe(
      HttpClientRequest.setHeader(writeHeader, "1"),
      HttpClientRequest.setBody(
        HttpBody.raw(counted(file.slice(start, end), onProgress), {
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
  readonly update: Option.Option<string>;
}

const addedNote = Effect.fnUntraced(function* addedNote({
  createdAt,
  from,
}: {
  readonly createdAt: number;
  readonly from: string;
}) {
  const place = { locale: "en-US", zone: DateTime.zoneMakeLocal() };
  const today = dayOf(place, yield* Clock.currentTimeMillis);

  return `added from ${from} on ${dateName(place, dayOf(place, createdAt), today, "short")}`;
});

const explainTaken = Effect.fnUntraced(function* explainTaken({
  _tag,
  alias,
  item,
}: AliasTaken) {
  const version = newestVersion(item);

  const advice =
    item.kind === "link"
      ? "Choose another name."
      : `To add a new version of it, use --update ${alias}. Otherwise choose another name.`;

  return yield* new Problem({
    code: _tag,
    message: `"${alias}" is already used by ${version.fileName}, ${yield* addedNote(version)}. ${advice}`,
  });
});

const outcomeNote = Effect.fnUntraced(function* outcomeNote({
  item,
  outcome,
  previous,
  version,
}: Uploaded) {
  const name = item.alias ?? version.fileName;

  if (outcome === "unchanged") {
    return `${name} already has these contents, ${yield* addedNote(version)}. No version was added.`;
  }

  return previous === null
    ? `Created ${name}. Nothing had that name.`
    : `Added a new version to ${name}. The previous one was ${yield* addedNote(previous)}.`;
});

const updateTarget = Effect.fnUntraced(function* updateTarget(given: string) {
  if (given.includes("/") || isItemId(given)) {
    const { id } = yield* locateItem(given);

    return ExistingItem.make({ id });
  }

  const alias = Schema.decodeOption(Alias)(given);

  if (Option.isNone(alias)) {
    return yield* new Problem({
      code: "InvalidArguments",
      message: `"${given}" can't be an alias. Use 1 to 63 lowercase letters, digits or hyphens, starting with a letter or digit.`,
    });
  }

  return AliasTarget.make({ alias: alias.value });
});

const targetOf = ({ as, update }: PutOptions) => {
  if (Option.isSome(as)) {
    return Effect.succeed(NewAlias.make({ alias: as.value }));
  }

  return Option.isSome(update)
    ? updateTarget(update.value)
    : Effect.succeed(NewItem.make({}));
};

const putLink = Effect.fn("putLink")(function* putLink(options: PutOptions) {
  const { items } = yield* Carryall;

  if ([options.as, options.name, options.update].some(Option.isSome)) {
    return yield* new Problem({
      code: "NotForLinks",
      message: "--as, --update and --name don't work with web links.",
    });
  }

  const item = yield* items.addLink({
    payload: {
      addedBy: yield* addedBy,
      kept: options.keep,
      url: options.source,
    },
  });

  return new Uploaded({
    item,
    outcome: "created",
    previous: null,
    version: newestVersion(item),
  });
});

const putFile = Effect.fn("putFile")(function* putFile(options: PutOptions) {
  const target = yield* targetOf(options);
  const source = yield* openSource(options.source);
  const fileName = Option.getOrElse(options.name, () => source.fileName);
  const { folder, size } = source;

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
      chunkBytes: size,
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
      const uploaded = yield* send(id);
      const { item, version } = uploaded;

      const stands =
        version.sha256 === (yield* contents) &&
        (Option.isSome(options.as) ||
          (version.number === newestVersion(item).number &&
            (!("alias" in target) || item.alias === target.alias)));

      return stands ? uploaded : null;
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

  const uploaded = resumed ?? (yield* send(null));
  yield* saved.forget;

  return uploaded;
});

const bothNames = new Problem({
  code: "InvalidArguments",
  message: "Use --as or --update, not both.",
});

export const put = Effect.fn("put")(function* put(options: PutOptions) {
  yield* Option.isSome(options.as) && Option.isSome(options.update)
    ? bothNames
    : Effect.void;

  const uploaded = yield* /^https?:\/\//iu.test(options.source)
    ? putLink(options)
    : Effect.scoped(putFile(options)).pipe(
        Effect.catchTag("AliasTaken", explainTaken)
      );

  const { item, outcome, previous, version } = uploaded;
  const described = yield* describe(item, version);

  const lines = [
    nameAndSize(described),
    described.link,
    ...(described.alias === null ? [] : [described.latest]),
    ...(Option.isSome(options.update)
      ? [printable(yield* outcomeNote(uploaded))]
      : []),
  ];

  yield* print({ ...described, outcome, previous }, lines.join("\n"));
});
