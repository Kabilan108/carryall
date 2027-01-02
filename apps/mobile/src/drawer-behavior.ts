import {
  hasContents,
  nameOf,
  previewOf,
  webAddress,
} from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import type { Item } from "@carryall/contracts/domain";
import { Option, Schema } from "effect";

export const drawerPreview = ({
  item,
  version,
}: Pick<Entry, "item" | "version">) =>
  hasContents(item, version) ? "archive" : previewOf(item, version);

export const afterPull = (
  expanded: boolean,
  distance: number,
  velocity: number,
  gap: number,
  travel = distance
): "dismiss" | "expand" | "preview" => {
  "worklet";
  const rest = expanded ? "expand" : "preview";

  if (distance * travel < 0 && velocity * travel >= 0) {
    return rest;
  }

  const flick =
    Math.abs(distance) > 8 && Math.abs(velocity) > 600
      ? Math.sign(velocity)
      : 0;

  if (flick !== 0 && flick !== Math.sign(distance)) {
    return rest;
  }

  const past = expanded ? distance - gap : distance;

  if (past > 72 || (past > 0 && flick > 0)) {
    return "dismiss";
  }

  if (expanded) {
    return distance > 72 || flick > 0 ? "preview" : rest;
  }

  return distance < -48 || flick < 0 ? "expand" : rest;
};

const launch = 0.72 / 0.32;

export const closingTime = (distance: number, velocity: number): number => {
  "worklet";

  return velocity > 0
    ? Math.min(220, Math.max(90, ((launch * distance) / velocity) * 1000))
    : 220;
};

export const slack = 48;

export const resist = (distance: number): number => {
  "worklet";

  return distance < 0
    ? -slack * (1 - 1 / ((-distance * 0.55) / slack + 1))
    : distance;
};

export const linkAddress = (item: Item): string | null => {
  const url = webAddress(item);

  if (
    url === null ||
    !/^https?:\/\/[^/?#]/iu.test(url) ||
    /[\s\\\p{Cc}]/u.test(url)
  ) {
    return null;
  }

  const parsed = Schema.decodeOption(Schema.URLFromString)(url);

  return Option.isSome(parsed) &&
    parsed.value.hostname !== "" &&
    parsed.value.port !== "0"
    ? url
    : null;
};

export const deletePrompt = ({ item, version }: Entry) => ({
  title:
    item.kind === "link" ? "Delete link?" : `Delete version ${version.number}?`,
  message: [
    linkAddress(item) ?? nameOf(item, version),
    item.alias === null ? null : `Alias ${item.alias}`,
    item.versions.length > 1 ? "Other versions will stay." : null,
    "This can’t be undone.",
  ]
    .filter(Boolean)
    .join("\n"),
  removal: { item, version: version.number },
});
