import type { Chosen } from "@carryall/client/state/app";
import { plural } from "@carryall/client/view/days";
import type { TextFormat } from "@carryall/client/view/files";
import { formatOf, nameOf } from "@carryall/client/view/files";
import { sheetText } from "@carryall/client/view/sheets";
import { readTable } from "@carryall/client/view/tables";
import type { Table } from "@carryall/client/view/tables";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { useMemo } from "react";
import type { Components } from "react-markdown";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { useApp } from "./hooks.ts";
import { Sheet } from "./sheet.tsx";

const TableView = ({
  most,
  table: { columns, rows },
}: {
  readonly most?: number;
  readonly table: Table;
}): ReactNode => {
  const wrap =
    most === undefined ? "wrap-anywhere whitespace-pre-wrap" : "truncate";

  const cell = (numeric: boolean) =>
    `w-max max-w-[420px] ${wrap} ${numeric ? "ml-auto text-right" : "text-left"}`;

  return (
    <table className="w-full border-separate border-spacing-0">
      <thead>
        <tr>
          {columns.map(({ name, numeric }, at) => (
            <th
              className="border-edge bg-raise sticky top-0 border-b px-3 py-2 align-bottom font-semibold"
              key={`${at} ${name}`}
            >
              <div className={cell(numeric)}>{name}</div>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, most).map((cells, line) => (
          <tr key={`${line} ${cells[0]}`}>
            {columns.map(({ name, numeric }, at) => (
              <td
                className="border-line border-b px-3 py-1.5 align-top"
                key={`${at} ${name}`}
              >
                <div className={cell(numeric)}>{cells[at]}</div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

const components: Components = {
  a: ({ children, href = "" }) =>
    /^(?:https?|mailto):/iu.test(href) ? (
      <a
        className="text-amber underline underline-offset-2"
        href={href}
        rel="noopener noreferrer"
        target="_blank"
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt = "" }) => <span className="text-dim">{alt}</span>,
  table: ({ children }) => (
    <div className="scroll-thin overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

export const PartialNote = (): ReactNode => (
  <p className="text-dim mt-3">
    Only part of this file is shown. Download it to read the rest.
  </p>
);

interface FormattedProps {
  readonly complete: boolean;
  readonly fallback: ReactNode;
  readonly format: TextFormat;
  readonly start?: boolean;
  readonly text: string;
}

export const Formatted = ({
  complete,
  fallback,
  format,
  start = false,
  text,
}: FormattedProps): ReactNode => {
  const table = useMemo(
    () =>
      format === "csv" || format === "tsv"
        ? readTable(text, format === "csv" ? "," : "\t", complete)
        : null,
    [complete, format, text]
  );

  if (format === "markdown") {
    const formatted = (
      <Markdown components={components} remarkPlugins={[remarkGfm]}>
        {text}
      </Markdown>
    );

    return start ? (
      <div className="markdown p-4">{formatted}</div>
    ) : (
      <div className="mx-auto w-full max-w-[760px] self-start">
        <div className="markdown bg-panel rounded-xl p-8 text-[15px]/6 max-[700px]:p-5">
          {formatted}
        </div>
        {!complete && <PartialNote />}
      </div>
    );
  }

  if (table === null) {
    return fallback;
  }

  return start ? (
    <>
      <TableView most={5} table={table} />
      {table.total !== null && (
        <p className="text-note text-dim mt-auto px-3 py-2">
          {plural(table.total, "row")}
        </p>
      )}
    </>
  ) : (
    <div className="bg-panel scroll-thin mx-auto max-h-[100cqh] w-fit max-w-full min-w-[min(720px,100%)] self-start overflow-auto rounded-xl">
      <TableView table={table} />
      {table.rows.length !== table.total && (
        <p className="text-dim sticky left-0 w-fit px-3 py-2">
          Only the first {plural(table.rows.length, "row")} are shown. Download
          the file to see the rest.
        </p>
      )}
    </div>
  );
};

export const FormattedStart = ({
  fallback,
  item,
  onView,
  version,
}: Chosen & {
  readonly fallback: ReactNode;
  readonly onView: () => void;
}): ReactNode => {
  const app = useApp();
  const format = formatOf(item, version);

  const text = useAtomValue(
    format === "markdown" ? app.firstLines(version) : app.textPreview(version)
  );

  if (AsyncResult.isFailure(text)) {
    return fallback;
  }

  return (
    <div className="bg-well relative h-[236px] overflow-hidden rounded-md hover:brightness-110">
      <div className="flex h-full flex-col" inert>
        {AsyncResult.isSuccess(text) && (
          <Formatted
            complete={version.size <= app.textPreviewBytes}
            fallback={<Sheet>{sheetText(text.value.slice(0, 2048))}</Sheet>}
            format={format}
            start
            text={text.value}
          />
        )}
      </div>
      <button
        aria-label={`View ${nameOf(item, version)}`}
        className="absolute inset-0 rounded-md focus-visible:-outline-offset-2"
        onClick={onView}
        type="button"
      />
    </div>
  );
};
