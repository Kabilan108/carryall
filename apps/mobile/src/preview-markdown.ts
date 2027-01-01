import type { Table } from "@carryall/client/view/tables";
import { Option } from "effect";
import { lexer } from "marked";
import type { MarkedToken, Token, Tokens } from "marked";

import { chunkLength, chunksOf } from "./preview-layout.ts";

const mostRows = 1000;

const mostCells = 50_000;

const mostColumns = 100;

interface Emphasis {
  readonly bold?: boolean;
  readonly code?: boolean;
  readonly deleted?: boolean;
  readonly href?: string;
  readonly italic?: boolean;
}

export interface Span extends Emphasis {
  readonly text: string;
}

export interface Block {
  readonly continues?: boolean;
  readonly indent: number;
  readonly quote: boolean;
  readonly heading?: number;
  readonly spans: readonly Span[];
  readonly table?: Table;
}

const isToken = <K extends MarkedToken["type"]>(
  token: Token,
  type: K
): token is Extract<MarkedToken, { type: K }> => token.type === type;

const inline = (
  tokens: readonly Token[],
  style: Emphasis = {}
): readonly Span[] =>
  tokens.flatMap((token): readonly Span[] => {
    if (isToken(token, "strong")) {
      return inline(token.tokens, { ...style, bold: true });
    }

    if (isToken(token, "em")) {
      return inline(token.tokens, { ...style, italic: true });
    }

    if (isToken(token, "del")) {
      return inline(token.tokens, { ...style, deleted: true });
    }

    if (isToken(token, "link")) {
      return inline(
        token.tokens,
        /^(?:https?:\/\/|mailto:)/iu.test(token.href)
          ? { ...style, href: token.href }
          : style
      );
    }

    if (isToken(token, "codespan")) {
      return [{ ...style, code: true, text: token.text }];
    }

    if (
      isToken(token, "image") ||
      isToken(token, "escape") ||
      isToken(token, "text")
    ) {
      return [{ ...style, text: token.text }];
    }

    return [{ ...style, text: token.type === "br" ? "\n" : token.raw }];
  });

const cellText = ({ tokens }: Tokens.TableCell): string =>
  inline(tokens)
    .map(({ text }) => text)
    .join("");

const readCells = ({ header, rows }: Tokens.Table): Table | null => {
  const shown = rows.slice(0, mostRows);

  return header.length > mostColumns ||
    header.length * (shown.length + 1) > mostCells
    ? null
    : {
        columns: header.map((cell) => ({
          name: cellText(cell),
          numeric: cell.align === "right",
        })),
        rows: shown.map((row) => row.map(cellText)),
        total: rows.length,
      };
};

const bounded = (block: Block): readonly Block[] => {
  if (block.table) {
    return [block];
  }

  const groups: Span[][] = [];
  let used = chunkLength;

  for (const span of block.spans) {
    for (const { start, text } of chunksOf(span.text)) {
      if (used >= chunkLength) {
        groups.push([]);
        used = 0;
      }

      groups.at(-1)?.push({ ...span, text });
      used =
        start + text.length < span.text.length
          ? chunkLength
          : used + text.length;
    }
  }

  return groups.map((spans, at) => ({
    ...block,
    continues: at < groups.length - 1,
    spans,
  }));
};

const blocks = (
  tokens: readonly Token[],
  indent = 0,
  quote = false
): readonly Block[] =>
  tokens.flatMap((token): readonly Block[] => {
    const layout = { indent, quote };

    if (
      token.type === "def" ||
      token.type === "space" ||
      token.type === "checkbox"
    ) {
      return [];
    }

    if (isToken(token, "heading")) {
      return [{ ...layout, heading: token.depth, spans: inline(token.tokens) }];
    }

    if (isToken(token, "blockquote")) {
      return blocks(token.tokens, indent, true);
    }

    if (isToken(token, "list")) {
      return token.items.flatMap((item, index) => {
        const bullet = token.start === "" ? "•" : `${token.start + index}.`;
        const check = item.checked === true ? "☑" : "☐";
        const prefix = { text: `${item.task ? check : bullet} ` };
        const [first, ...rest] = blocks(item.tokens, indent + 1, quote);

        return [
          {
            ...layout,
            ...first,
            indent,
            spans: [prefix, ...(first?.spans ?? [])],
          },
          ...rest,
        ];
      });
    }

    if (isToken(token, "code")) {
      return [{ ...layout, spans: [{ text: token.text, code: true }] }];
    }

    if (isToken(token, "table")) {
      const table = readCells(token);

      return [
        table
          ? { ...layout, spans: [], table }
          : { ...layout, spans: [{ text: token.raw, code: true }] },
      ];
    }

    if (isToken(token, "paragraph") || isToken(token, "text")) {
      return [
        {
          ...layout,
          spans: token.tokens ? inline(token.tokens) : [{ text: token.text }],
        },
      ];
    }

    return [{ ...layout, spans: [{ text: token.raw }] }];
  });

const parse = Option.liftThrowable((text: string) =>
  blocks(lexer(text)).flatMap(bounded)
);

export const readMarkdown = (text: string): readonly Block[] | null =>
  Option.getOrNull(parse(text));
