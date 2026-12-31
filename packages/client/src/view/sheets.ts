import type { Item, Match, Version } from "@carryall/contracts/domain";

import { thumbnailOf, typeOf } from "./files.ts";

const escape = String.fromCodePoint(27);

const bell = String.fromCodePoint(7);

const terminalCodes = new RegExp(
  [
    `${escape}\\][^${bell}${escape}]*(?:${bell}|${escape}\\\\|$)`,
    `${escape}\\[[0-?]*[ -/]*(?:[@-~]|$)`,
    `${escape}[ -/]*(?:[0-~]|$)`,
  ].join("|"),
  "gu"
);

const longestLead = 36;

export const hasSheet = (item: Item, version: Version): boolean =>
  typeOf(item, version) === "text" &&
  version.size > 0 &&
  thumbnailOf(item, version) === null;

export const sheetText = (start: string): string | null => {
  if (start.includes("\0")) {
    return null;
  }

  const text = start
    .replaceAll(terminalCodes, "")
    .replaceAll(/\r\n?/gu, "\n")
    .replaceAll(/[^\P{Cc}\n\t]/gu, "")
    .replace(/\u{FFFD}+$/u, "")
    .replace(/^(?:[ \t]*\n)+/u, "")
    .trimEnd();

  return text === "" ? null : text;
};

export const sheetAround = ({
  after,
  before,
  hit,
}: Match): Pick<Match, "after" | "before" | "hit"> => ({
  after,
  before:
    before.length > longestLead
      ? `…${before.slice(-longestLead).replace(/^\S*\s/u, "")}`
      : before,
  hit,
});
