import { Carryall } from "@carryall/client/api";
import type { Listing } from "@carryall/client/state/items";
import type { SendRange } from "@carryall/client/uploader";
import { upload } from "@carryall/client/uploader";
import type { Failure } from "@carryall/client/view/failures";
import { failureText } from "@carryall/client/view/failures";
import { nameOf, newestVersion } from "@carryall/client/view/files";
import type { Item, ItemId } from "@carryall/contracts/domain";
import {
  Alias,
  ItemKind,
  Sha256,
  UploadId,
  UploadTarget,
} from "@carryall/contracts/domain";
import { AliasTaken, Refused } from "@carryall/contracts/errors";
import { reservedAliases } from "@carryall/contracts/routes";
import { Effect, Function, Option, Schema } from "effect";

export const Job = Schema.Struct({
  attempt: Schema.optionalKey(Schema.NonEmptyString),
  batch: Schema.NonEmptyString,
  fileName: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  kind: ItemKind,
  mediaType: Schema.String,
  options: Schema.optionalKey(Schema.String),
  problem: Schema.optionalKey(Schema.String),
  sent: Schema.Int,
  sha256: Schema.String,
  size: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  state: Schema.Literals(["draft", "queued", "sending", "failed"]),
  uploadId: Schema.optionalKey(UploadId),
  url: Schema.optionalKey(Schema.String),
});

export type Job = typeof Job.Type;

export const Destination = Schema.fromJsonString(
  Schema.Struct({
    origin: Schema.NonEmptyString,
    kept: Schema.Boolean,
    updateAlias: Schema.optionalKey(Alias),
    target: UploadTarget,
  })
);

export const destination = Schema.encodeSync(Destination);

export const savedDestination = (job: Job) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Destination)(job.options));

const [newItem, updateItem, unboundAlias, newAlias] = UploadTarget.members;

export const shareOptions = (
  origin: string,
  kept: boolean,
  name: string,
  existing: Item | undefined,
  approved: ItemId | null
) => {
  if (name === "" && approved === null) {
    return destination({ origin, kept, target: newItem.make({}) });
  }

  if (!Schema.is(Alias)(name) || reservedAliases.has(name)) {
    return null;
  }

  if (!existing) {
    return approved === null
      ? destination({ origin, kept, target: newAlias.make({ alias: name }) })
      : null;
  }

  if (
    existing.kind === "link" ||
    existing.alias !== name ||
    existing.id !== approved
  ) {
    return null;
  }

  return destination({
    origin,
    kept,
    target: updateItem.make({ id: existing.id }),
    updateAlias: name,
  });
};

export const aliasCheck = (
  saved: typeof Destination.Type | undefined,
  alias: string,
  listing: Listing
) => {
  if (!saved || saved.updateAlias !== alias) {
    return null;
  }

  if (listing.problem !== null) {
    return "Can’t check this alias while offline. Retry uses the original item.";
  }

  return listing.revision === null ? "Checking this alias…" : null;
};

export const aliasOwner = (item: Item) => {
  const version = newestVersion(item);
  const name = item.url ?? nameOf(item, version);

  return `${name} · v${version.number} · ${version.from}`;
};

export const transferProblem = (error: Failure) =>
  Schema.is(AliasTaken)(error)
    ? `“${error.alias}” belongs to ${aliasOwner(error.item)}`
    : failureText(error);

interface Transfer {
  readonly job: Job;
  readonly origin: string;
  readonly started: (id: UploadId) => Effect.Effect<void>;
  readonly send: SendRange;
}

export const runTransfer = Effect.fn("mobile.runTransfer")(
  function* runTransfer({ job, origin, started, send }: Transfer) {
    const saved = yield* Schema.decodeUnknownEffect(Destination)(job.options);

    if (saved.origin !== origin) {
      return yield* new Refused({
        reason: "This upload belongs to a different Carryall server.",
      });
    }

    const { kept, target } = saved;
    const { fileName, size, mediaType, kind } = job;

    if (Schema.is(unboundAlias)(target)) {
      return yield* new Refused({
        reason: "Edit this upload to confirm which item to update.",
      });
    }

    if (kind === "link") {
      const { items } = yield* Carryall;

      const url = yield* Schema.decodeUnknownEffect(
        Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/iu))
      )(job.url);

      return yield* items.addLink({
        payload: { url, addedBy: "you", kept, requestId: job.id },
      });
    }

    const hash = yield* Schema.decodeEffect(Sha256)(job.sha256);

    const result = yield* upload({
      onProgress: Function.constVoid,
      onStarted: started,
      payload: {
        fileName,
        size,
        mediaType,
        kind,
        kept,
        target,
        addedBy: "you",
      },
      resume: job.uploadId ?? null,
      send,
      sha256: Effect.succeed(hash),
    });

    return result.item;
  }
);
