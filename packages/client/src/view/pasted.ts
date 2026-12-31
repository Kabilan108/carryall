import { Data } from "effect";

export type Pasted = Data.TaggedEnum<{
  Link: { readonly url: string };
  Text: { readonly fileName: string; readonly text: string };
}>;

export const Pasted = Data.taggedEnum<Pasted>();

const longestName = 40;

const nameFrom = (text: string): string => {
  const [firstLine = ""] = text.trim().split("\n");

  const words = firstLine
    .replaceAll(/[^\p{L}\p{N} _.-]+/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .replace(/^[\s.]+/u, "")
    .slice(0, longestName)
    .trim();

  return `${words === "" ? "Pasted text" : words}.txt`;
};

export const readPasted = (text: string): Pasted | null => {
  const trimmed = text.trim();

  if (trimmed === "") {
    return null;
  }

  return /^https?:\/\/\S+$/iu.test(trimmed)
    ? Pasted.Link({ url: trimmed })
    : Pasted.Text({ fileName: nameFrom(text), text });
};
