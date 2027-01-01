import type { Chosen } from "@carryall/client/state/app";
import type { Region } from "@carryall/client/view/crop";
import type { Preview } from "@carryall/client/view/files";
import { nameOf, pictureOf, previewOf } from "@carryall/client/view/files";
import type { Match, Version } from "@carryall/contracts/domain";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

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
    const show = () => {
      ref.current?.scrollIntoView({ block: "center" });
    };

    show();
    window.addEventListener("resize", show);

    return () => {
      window.removeEventListener("resize", show);
    };
  }, []);

  return (
    <mark className="bg-mark text-on-amber rounded-[3px]" ref={ref}>
      {children}
    </mark>
  );
};

const TextPage = ({
  children,
  partial,
}: {
  readonly children: ReactNode;
  readonly partial: boolean;
}): ReactNode => (
  <div className="mx-auto w-full max-w-[900px]">
    <pre className="bg-panel rounded-md p-5 font-mono text-[13px]/5 wrap-anywhere whitespace-pre-wrap">
      {children}
    </pre>
    {partial && (
      <p className="text-dim mt-3">
        Only part of this file is shown. Download it to read the rest.
      </p>
    )}
  </div>
);

const StartOfText = ({ version }: { readonly version: Version }): ReactNode => {
  const app = useApp();

  const text = AsyncResult.match(useAtomValue(app.textPreview(version)), {
    onFailure: () => "This file can’t be shown right now.",
    onInitial: () => "Loading",
    onSuccess: ({ value }) => value,
  });

  return (
    <TextPage partial={version.size > app.textPreviewBytes}>
      {version.size === 0 ? "This file is empty." : text}
    </TextPage>
  );
};

const TextAroundMatch = ({
  item,
  version,
  words,
}: Chosen & { readonly words: string }): ReactNode => {
  const text = useAtomValue(
    useApp().foundText({ id: item.id, number: version.number, words })
  );

  return AsyncResult.match(text, {
    onFailure: () => <StartOfText version={version} />,
    onInitial: () => <TextPage partial={false}>Loading</TextPage>,
    onSuccess: ({ value: { after, before, hit, partial } }) => (
      <TextPage partial={partial}>
        {before}
        <Mark>{hit}</Mark>
        {after}
      </TextPage>
    ),
  });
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
  const { words } = useAtomValue(useApp().contents).search;

  if (preview === "text") {
    return match?.source === "text" ? (
      <TextAroundMatch item={item} version={version} words={words} />
    ) : (
      <StartOfText version={version} />
    );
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
