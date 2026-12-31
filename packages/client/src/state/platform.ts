import type { Effect, Layer } from "effect";
import { Schema } from "effect";
import type { HttpClient } from "effect/http";

import type { Carryall } from "../api.ts";
import type { SendRange } from "../uploader.ts";
import type { Place } from "../view/days.ts";

export class CopyFailed extends Schema.TaggedError<CopyFailed>()("CopyFailed", {
  cause: Schema.Defect(),
}) {}

export interface LocalFile {
  readonly fileName: string;
  readonly mediaType: string;
  readonly send: SendRange;
  readonly size: number;
}

export interface Platform {
  readonly active: boolean;
  readonly copy: (text: string) => Effect.Effect<void, CopyFailed>;
  readonly layer: Layer.Layer<Carryall | HttpClient.HttpClient>;
  readonly origin: string;
  readonly place: Place;
  readonly textFile: (fileName: string, text: string) => LocalFile;
}
