import { nameOf, webAddress } from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import type { Item } from "@carryall/contracts/domain";

export const afterPull = (
  expanded: boolean,
  distance: number,
  velocity: number
): "dismiss" | "expand" | "preview" => {
  "worklet";

  if (distance > 72 || (distance > 8 && velocity > 600)) {
    return "dismiss";
  }

  if (expanded || distance < -48 || (distance < -8 && velocity < -600)) {
    return "expand";
  }

  return "preview";
};

export const linkAddress = (item: Item): string | null => {
  const url = webAddress(item);

  return item.kind === "link" &&
    url !== null &&
    /^https?:\/\/[^/?#\s]+\S*$/iu.test(url)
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
