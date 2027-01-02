import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import {
  Alias,
  ArchiveContents,
  FoundText,
  Item,
  ItemId,
  ItemKind,
  SearchHit,
  Sender,
  Sha256,
  Status,
  Upload,
  Uploaded,
  UploadId,
  UploadTarget,
} from "./domain.ts";
import {
  AliasTaken,
  DriveFull,
  HashMismatch,
  NotFound,
  Refused,
  UploadIncomplete,
} from "./errors.ts";

export class ItemList extends Schema.Class<ItemList>("ItemList")({
  revision: Schema.Int,
  items: Schema.NullOr(Schema.Array(Item)),
}) {}

export class ItemsGroup extends HttpApiGroup.make("items")
  .add(
    HttpApiEndpoint.get("list", "/items", {
      query: { since: Schema.optional(Schema.FiniteFromString) },
      success: ItemList,
      error: Refused,
    }),
    HttpApiEndpoint.get("get", "/items/:id", {
      params: { id: ItemId },
      success: Item,
      error: [NotFound, Refused],
    }),
    HttpApiEndpoint.patch("update", "/items/:id", {
      params: { id: ItemId },
      payload: Schema.Struct({
        kept: Schema.optionalKey(Schema.Boolean),
        alias: Schema.optionalKey(Schema.NullOr(Alias)),
      }),
      success: Item,
      error: [NotFound, Refused, AliasTaken],
    }),
    HttpApiEndpoint.delete("remove", "/items/:id", {
      params: { id: ItemId },
      error: [NotFound, Refused],
    }),
    HttpApiEndpoint.delete("removeVersion", "/items/:id/versions/:number", {
      params: { id: ItemId, number: Schema.FiniteFromString },
      error: [NotFound, Refused],
    }),
    HttpApiEndpoint.get("contents", "/items/:id/versions/:number/contents", {
      params: { id: ItemId, number: Schema.FiniteFromString },
      success: ArchiveContents,
      error: [NotFound, Refused],
    }),
    HttpApiEndpoint.get("foundText", "/items/:id/versions/:number/text", {
      params: { id: ItemId, number: Schema.FiniteFromString },
      query: { q: Schema.String },
      success: FoundText,
      error: [NotFound, Refused],
    }),
    HttpApiEndpoint.post("addLink", "/links", {
      payload: Schema.Struct({
        url: Schema.String,
        addedBy: Sender,
        kept: Schema.Boolean,
        requestId: Schema.optionalKey(Schema.String.check(Schema.isUUID(4))),
      }),
      success: Item,
      error: Refused,
    })
  )
  .prefix("/api") {}

export class UploadsGroup extends HttpApiGroup.make("uploads")
  .add(
    HttpApiEndpoint.post("create", "/uploads", {
      payload: Schema.Struct({
        fileName: Schema.String,
        size: Schema.Int,
        mediaType: Schema.String,
        kind: ItemKind,
        folder: Schema.optionalKey(Schema.Boolean),
        target: UploadTarget,
        addedBy: Sender,
        kept: Schema.Boolean,
      }),
      success: Upload,
      error: [NotFound, Refused, AliasTaken, DriveFull],
    }),
    HttpApiEndpoint.get("get", "/uploads/:id", {
      params: { id: UploadId },
      success: Upload,
      error: [NotFound, Refused, AliasTaken],
    }),
    HttpApiEndpoint.post("finish", "/uploads/:id/finish", {
      params: { id: UploadId },
      payload: Schema.Struct({ sha256: Schema.NullOr(Sha256) }),
      success: Uploaded,
      error: [NotFound, Refused, AliasTaken, UploadIncomplete, HashMismatch],
    }),
    HttpApiEndpoint.delete("cancel", "/uploads/:id", {
      params: { id: UploadId },
      error: [NotFound, Refused],
    })
  )
  .prefix("/api") {}

export class SystemGroup extends HttpApiGroup.make("system")
  .add(
    HttpApiEndpoint.get("status", "/status", {
      success: Status,
      error: Refused,
    }),
    HttpApiEndpoint.get("search", "/search", {
      query: { q: Schema.String },
      success: Schema.Array(SearchHit),
      error: Refused,
    })
  )
  .prefix("/api") {}

export class CarryallApi extends HttpApi.make("carryall")
  .add(ItemsGroup)
  .add(UploadsGroup)
  .add(SystemGroup) {}
