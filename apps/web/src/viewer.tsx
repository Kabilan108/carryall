import type { App, Chosen } from "@carryall/client/state/app";
import type { Region } from "@carryall/client/view/crop";
import type { Preview } from "@carryall/client/view/files";
import { nameOf, pictureOf, previewOf } from "@carryall/client/view/files";
import { textAround } from "@carryall/client/view/passage";
import type { Match, Version } from "@carryall/contracts/domain";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef } from "react";

import { iconButton, Modal } from "./controls.tsx";
import { DownloadButton } from "./details.tsx";
import { useApp } from "./hooks.ts";
import { Player } from "./media.tsx";
import { Highlight } from "./picture.tsx";

const FullPicture = ({
  box,
  label,
  src,
}: {
  readonly box: Region | null;
  readonly label: string;
  readonly src: string;
}): ReactNode => (
  <span className="relative m-auto block w-fit">
    <img
      alt={label}
      className="bg-well block h-auto max-h-none max-w-full rounded-md"
      key={src}
      onLoad={({ currentTarget }) => {
        currentTarget.nextElementSibling?.scrollIntoView({ block: "center" });
      }}
      src={src}
    />
    {box && <Highlight box={box} />}
  </span>
);

const Mark = ({ children }: { readonly children: ReactNode }): ReactNode => {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    ref.current?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <mark className="bg-mark text-on-amber rounded-[3px]" ref={ref}>
      {children}
    </mark>
  );
};

const TextContents = ({
  app,
  match,
  version,
}: {
  readonly app: App;
  readonly match: Match | null;
  readonly version: Version;
}): ReactNode => {
  const inText = match?.source === "text" ? match : null;

  const text = AsyncResult.match(
    useAtomValue(
      inText === null ? app.textPreview(version) : app.searchedText(version)
    ),
    {
      onFailure: () => "This file can’t be shown right now.",
      onInitial: () => "Loading",
      onSuccess: ({ value }) => value,
    }
  );

  const { after, before, hit, partial } = useMemo(
    () => textAround(text, inText, app.textPreviewBytes),
    [app, inText, text]
  );

  return (
    <div className="mx-auto w-full max-w-[900px]">
      <pre className="bg-panel rounded-md p-5 font-mono text-[13px]/5 wrap-anywhere whitespace-pre-wrap">
        {version.size === 0 ? "This file is empty." : before}
        {hit !== "" && <Mark>{hit}</Mark>}
        {after}
      </pre>
      {(partial || version.size > app.textPreviewBytes) && (
        <p className="text-dim mt-3">
          Only part of this file is shown. Download it to read the rest.
        </p>
      )}
    </div>
  );
};

const Contents = ({
  chosen: { item, version },
  match,
  page,
  preview,
}: {
  readonly chosen: Chosen;
  readonly match: Match | null;
  readonly page: number;
  readonly preview: Preview;
}): ReactNode => {
  const app = useApp();

  if (preview === "text") {
    return <TextContents app={app} match={match} version={version} />;
  }

  if (preview === "audio" || preview === "video") {
    return (
      <Player
        className={
          preview === "video"
            ? "m-auto max-h-full max-w-full"
            : "m-auto w-full max-w-[560px]"
        }
        item={item}
        kind={preview}
        version={version}
      />
    );
  }

  const src = pictureOf(item, version, page);
  const onThisPage = match?.page === null || match?.page === page;

  return src === null ? (
    <p className="text-dim m-auto">This file has no preview.</p>
  ) : (
    <FullPicture
      box={onThisPage ? (match?.box ?? null) : null}
      label={
        preview === "pages"
          ? `${nameOf(item, version)}, page ${page}`
          : nameOf(item, version)
      }
      src={src}
    />
  );
};

export const Viewer = ({
  chosen,
  match,
  onClose,
  onPage,
  page,
}: {
  readonly chosen: Chosen;
  readonly match: Match | null;
  readonly onClose: () => void;
  readonly onPage: (page: number) => void;
  readonly page: number;
}): ReactNode => {
  const { item, version } = chosen;
  const preview = previewOf(item, version);
  const pages = preview === "pages" ? (version.pageCount ?? 1) : 1;

  const turn = (by: number) => {
    const next = page + by;

    if (next >= 1 && next <= pages) {
      onPage(next);
    }
  };

  return (
    <Modal
      className="size-full max-h-none max-w-none bg-[#0d0e0f]"
      label={nameOf(item, version)}
      onClose={onClose}
    >
      <div
        className="grid h-dvh grid-rows-[auto_minmax(0,1fr)]"
        onKeyDown={({ key }) => {
          if (key === "ArrowLeft") {
            turn(-1);
          } else if (key === "ArrowRight") {
            turn(1);
          }
        }}
        role="presentation"
      >
        <div className="border-line bg-page flex items-center gap-2 border-b px-3 py-2.5">
          <button
            aria-label="Close"
            className={iconButton}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden className="size-5" />
          </button>
          <span className="min-w-0 flex-1 truncate font-semibold">
            {nameOf(item, version)}
          </span>
          {pages > 1 && (
            <span className="text-dim flex items-center">
              <button
                aria-label="Previous page"
                className={`${iconButton} disabled:opacity-40`}
                disabled={page <= 1}
                onClick={() => {
                  turn(-1);
                }}
                type="button"
              >
                <ChevronLeft aria-hidden className="size-5" />
              </button>
              <span aria-live="polite" className="whitespace-nowrap">
                {page} of {pages}
              </span>
              <button
                aria-label="Next page"
                className={`${iconButton} disabled:opacity-40`}
                disabled={page >= pages}
                onClick={() => {
                  turn(1);
                }}
                type="button"
              >
                <ChevronRight aria-hidden className="size-5" />
              </button>
            </span>
          )}
          <DownloadButton
            className="h-10 max-[700px]:hidden"
            item={item}
            version={version}
          />
        </div>
        <div className="scroll-thin flex overflow-auto p-4" key={page}>
          <Contents
            chosen={chosen}
            match={match}
            page={page}
            preview={preview}
          />
        </div>
      </div>
    </Modal>
  );
};
