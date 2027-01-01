import { Schema } from "effect";

import { Item } from "./domain.ts";

export class NotFound extends Schema.TaggedError<NotFound>()(
  "NotFound",
  { what: Schema.String },
  { httpApiStatus: 404 }
) {}

export class Refused extends Schema.TaggedError<Refused>()(
  "Refused",
  { reason: Schema.String },
  { httpApiStatus: 403 }
) {}

export class AliasTaken extends Schema.TaggedError<AliasTaken>()(
  "AliasTaken",
  { alias: Schema.String, item: Item },
  { httpApiStatus: 409 }
) {}

export class DriveFull extends Schema.TaggedError<DriveFull>()(
  "DriveFull",
  { freeBytes: Schema.Int },
  { httpApiStatus: 507 }
) {}

export class OffsetMismatch extends Schema.TaggedError<OffsetMismatch>()(
  "OffsetMismatch",
  { offset: Schema.Int },
  { httpApiStatus: 409 }
) {}

export class UploadIncomplete extends Schema.TaggedError<UploadIncomplete>()(
  "UploadIncomplete",
  { offset: Schema.Int, size: Schema.Int },
  { httpApiStatus: 409 }
) {}

export class HashMismatch extends Schema.TaggedError<HashMismatch>()(
  "HashMismatch",
  { expected: Schema.String, actual: Schema.String },
  { httpApiStatus: 422 }
) {}
