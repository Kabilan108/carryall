import type { Chosen } from "@carryall/client/state/app";
import type { ContentsRow } from "@carryall/client/view/contents";
import {
  contentsRows,
  foldersIn,
  openable,
} from "@carryall/client/view/contents";
import { plural } from "@carryall/client/view/days";
import { nameOf } from "@carryall/client/view/files";
import { sizeLabel } from "@carryall/client/view/sizes";
import { ArchiveContents } from "@carryall/contracts/domain";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Folder,
  FolderOpen,
} from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { NameIcon } from "./file-icon.tsx";
import { useApp } from "./hooks.ts";

const mostAtFirst = 9;

const shownAtFirst = 7;

const rowsInView = 8;

const deepestIndent = 8;

const noFolders: ReadonlySet<string> = new Set();

const noContents = new ArchiveContents({ entries: [], total: 0 });

const row =
  "flex h-7 w-full items-center gap-2 px-3 text-left max-[700px]:h-9 pointer-coarse:h-9";

const headerButton =
  "text-dim hover:text-ink hover:bg-edge/50 flex h-7 items-center rounded-md px-1.5 font-medium max-[700px]:h-9 max-[700px]:px-2.5 pointer-coarse:h-9 pointer-coarse:px-2.5";

const Row = ({
  onToggle,
  shown,
  spaced,
}: {
  readonly onToggle: (path: string) => void;
  readonly shown: ContentsRow;
  readonly spaced: boolean;
}): ReactNode => {
  const indent = (
    <span
      aria-hidden
      className="-mr-2 shrink-0"
      style={{ width: Math.min(shown.depth, deepestIndent) * 18 }}
    />
  );

  if (shown.kind === "more") {
    return (
      <span className={`${row} text-note text-dim`}>
        {indent}
        and {shown.count} more
      </span>
    );
  }

  const { entry, name, open } = shown;
  const FolderIcon = open ? FolderOpen : Folder;

  const label = (
    <>
      {entry.folder ? (
        <FolderIcon
          aria-label="Folder"
          className="text-dim size-4 shrink-0"
          strokeWidth={1.75}
        />
      ) : (
        <NameIcon name={name} />
      )}
      <span className="min-w-0 flex-1 truncate" title={name}>
        {name}
      </span>
      <small className="text-note text-dim shrink-0">
        {sizeLabel(entry.size)}
      </small>
    </>
  );

  return openable(entry) ? (
    <button
      aria-expanded={open}
      className={`${row} hover:bg-edge/40 focus-visible:-outline-offset-2`}
      onClick={() => {
        onToggle(entry.path);
      }}
      type="button"
    >
      {indent}
      <ChevronRight
        aria-hidden
        className={`text-dim size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
      />
      {label}
    </button>
  ) : (
    <span className={row}>
      {indent}
      {spaced && <span aria-hidden className="w-4 shrink-0" />}
      {label}
    </span>
  );
};

export const ContentsList = ({
  fallback,
  item,
  version,
}: Chosen & { readonly fallback: ReactNode }): ReactNode => {
  const result = useAtomValue(
    useApp().contentsOf({ id: item.id, number: version.number })
  );

  const [open, setOpen] = useState(noFolders);
  const [showsAll, setShowsAll] = useState(false);

  if (AsyncResult.isFailure(result)) {
    return fallback;
  }

  const loading = AsyncResult.isInitial(result);
  const contents = AsyncResult.getOrElse(result, () => noContents);
  const folders = foldersIn(contents);
  const long = contents.total > mostAtFirst;
  const short = long && !showsAll;
  const fixed = long || folders.length > 0;
  const rows = contentsRows(contents, open);
  const FoldIcon = open.size > 0 ? ChevronsDownUp : ChevronsUpDown;
  const foldLabel = open.size > 0 ? "Close all folders" : "Open all folders";

  const openFolders = (next: ReadonlySet<string>) => {
    setOpen(next);

    if (next.size > 0) {
      setShowsAll(true);
    }
  };

  return (
    <div
      aria-label={`In ${nameOf(item, version)}`}
      className={`bg-well flex w-full flex-col overflow-hidden rounded-md ${fixed ? "h-[308px] max-[700px]:h-[348px] pointer-coarse:h-[348px]" : "min-h-[168px] max-[700px]:min-h-0"}`}
      role="region"
    >
      <div className="border-edge/60 flex h-8 shrink-0 items-center border-b pr-1.5 pl-3 max-[700px]:h-10 pointer-coarse:h-10">
        <span className="text-note text-dim flex-1">
          {loading ? "Loading" : plural(contents.total, "item")}
        </span>
        {long && showsAll && (
          <button
            className={headerButton}
            onClick={() => {
              setOpen(noFolders);
              setShowsAll(false);
            }}
            type="button"
          >
            Show fewer
          </button>
        )}
        {folders.length > 0 && (
          <button
            aria-label={foldLabel}
            className={headerButton}
            onClick={() => {
              openFolders(open.size > 0 ? noFolders : new Set(folders));
            }}
            title={foldLabel}
            type="button"
          >
            <FoldIcon aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <ul
        className={`scroll-thin min-h-0 [scrollbar-gutter:stable] py-1 ${short ? "shrink-0 overflow-hidden" : "overflow-y-auto overscroll-contain"}`}
        data-scrolls={
          fixed && !short && rows.length > rowsInView ? "" : undefined
        }
        key={String(short)}
      >
        {(short ? rows.slice(0, shownAtFirst) : rows).map((shown) => (
          <li key={shown.kind === "more" ? `${shown.path}/` : shown.entry.path}>
            <Row
              onToggle={(path) => {
                const next = new Set(open);

                if (!next.delete(path)) {
                  next.add(path);
                }

                openFolders(next);
              }}
              shown={shown}
              spaced={folders.length > 0}
            />
          </li>
        ))}
      </ul>
      {short && (
        <button
          className="text-amber min-h-0 flex-1 px-3 text-left font-semibold focus-visible:-outline-offset-2"
          onClick={() => {
            setShowsAll(true);
          }}
          type="button"
        >
          Show all {contents.total}
        </button>
      )}
    </div>
  );
};
