import { Effect, Schema } from "effect";

export const ItemId = Schema.String.pipe(Schema.brand("ItemId"));

export type ItemId = typeof ItemId.Type;

export const UploadId = Schema.String.pipe(Schema.brand("UploadId"));

export type UploadId = typeof UploadId.Type;

export const Alias = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,62}$/u)
).pipe(Schema.brand("Alias"));

export type Alias = typeof Alias.Type;

export const Sha256 = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/u)
).pipe(Schema.brand("Sha256"));

export type Sha256 = typeof Sha256.Type;

export const EpochMillis = Schema.Int;

export const Sender = Schema.Literals(["you", "agent"]);

export type Sender = typeof Sender.Type;

export const ItemKind = Schema.Literals(["file", "text", "link"]);

export type ItemKind = typeof ItemKind.Type;

export const Processing = Schema.Literals(["pending", "ready", "none"]);

export type Processing = typeof Processing.Type;

export class Version extends Schema.Class<Version>("Version")({
  number: Schema.Int,
  sha256: Sha256,
  size: Schema.Int,
  fileName: Schema.String,
  mediaType: Schema.String,
  folder: Schema.Boolean,
  from: Schema.String,
  addedBy: Sender,
  createdAt: EpochMillis,
  expiresAt: Schema.NullOr(EpochMillis),
  thumbnail: Processing,
  pageCount: Schema.NullOr(Schema.Int),
  seconds: Schema.NullOr(Schema.Int).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null))
  ),
}) {}

export class Item extends Schema.Class<Item>("Item")({
  id: ItemId,
  kind: ItemKind,
  name: Schema.String,
  alias: Schema.NullOr(Alias),
  url: Schema.NullOr(Schema.String),
  kept: Schema.Boolean,
  createdAt: EpochMillis,
  updatedAt: EpochMillis,
  versions: Schema.NonEmptyArray(Version),
}) {}

export class Box extends Schema.Class<Box>("Box")({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
}) {}

export class Match extends Schema.Class<Match>("Match")({
  source: Schema.Literals(["name", "text", "pdf", "image"]),
  page: Schema.NullOr(Schema.Int),
  before: Schema.String,
  hit: Schema.String,
  after: Schema.String,
  box: Schema.NullOr(Box),
}) {}

export class SearchHit extends Schema.Class<SearchHit>("SearchHit")({
  itemId: ItemId,
  version: Schema.Int,
  matches: Schema.NonEmptyArray(Match),
}) {}

export const ArchiveEntry = Schema.Struct({
  path: Schema.String,
  folder: Schema.Boolean,
  items: Schema.Int,
  size: Schema.Int,
});

export type ArchiveEntry = typeof ArchiveEntry.Type;

export class ArchiveContents extends Schema.Class<ArchiveContents>(
  "ArchiveContents"
)({
  entries: Schema.Array(ArchiveEntry),
  total: Schema.Int,
}) {}

export class FoundText extends Schema.Class<FoundText>("FoundText")({
  before: Schema.String,
  hit: Schema.String,
  after: Schema.String,
  partial: Schema.Boolean,
}) {}

export const UploadTarget = Schema.Union([
  Schema.TaggedStruct("NewItem", {}),
  Schema.TaggedStruct("Item", { id: ItemId }),
  Schema.TaggedStruct("Alias", { alias: Alias }),
  Schema.TaggedStruct("NewAlias", { alias: Alias }),
]);

export type UploadTarget = typeof UploadTarget.Type;

export class Upload extends Schema.Class<Upload>("Upload")({
  id: UploadId,
  size: Schema.Int,
  offset: Schema.Int,
}) {}

export class Uploaded extends Schema.Class<Uploaded>("Uploaded")({
  item: Item,
  version: Version,
  outcome: Schema.Literals(["created", "added", "unchanged"]),
  previous: Schema.NullOr(
    Schema.Struct({ from: Schema.String, createdAt: EpochMillis })
  ),
}) {}

export const DeviceKind = Schema.Literals([
  "desktop",
  "laptop",
  "phone",
  "server",
  "tablet",
]);

export type DeviceKind = typeof DeviceKind.Type;

export class Status extends Schema.Class<Status>("Status")({
  version: Schema.String,
  device: Schema.String,
  deviceKinds: Schema.Record(Schema.String, DeviceKind).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({}))
  ),
  freeBytes: Schema.Int,
  acceptingUploads: Schema.Boolean,
}) {}
