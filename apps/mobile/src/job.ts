import { Carryall } from "@carryall/client/api";
import type { SendRange } from "@carryall/client/uploader";
import { upload } from "@carryall/client/uploader";
import {
  ItemKind,
  Sha256,
  UploadId,
  UploadTarget,
} from "@carryall/contracts/domain";
import { Refused } from "@carryall/contracts/errors";
import { Effect, Function, Schema } from "effect";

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
    target: UploadTarget,
  })
);

export const destination = Schema.encodeSync(Destination);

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
