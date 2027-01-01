import type { Chosen, ShownText } from "@carryall/client/state/app";
import type { Region } from "@carryall/client/view/crop";
import type { Preview, TextFormat } from "@carryall/client/view/files";
import {
  formatOf,
  nameOf,
  pictureOf,
  previewOf,
} from "@carryall/client/view/files";
import type { Match, Version } from "@carryall/contracts/domain";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { ChevronLeft, ChevronRight, Copy, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { iconButton, Modal } from "./controls.tsx";
import { DownloadButton } from "./details.tsx";
import { Formatted, PartialNote } from "./formatted.tsx";
import { useApp } from "./hooks.ts";
import { Player } from "./media.tsx";
import { Highlight, isTall } from "./picture.tsx";
import { Toast } from "./toast.tsx";

const FullPicture = ({
  box,
  fits,
  label,
  src,
}: {
  readonly box: Region | null;
  readonly fits: boolean;
  readonly label: string;
  readonly src: string;
}): ReactNode => {
  const [tall, setTall] = useState(false);

  return (
    <span className="relative m-auto block w-fit">
      <img
        alt={label}
        className={`bg-well block h-auto max-w-full rounded-md ${fits && !tall ? "max-h-[100cqh]" : "max-h-none"}`}
        key={src}
        onLoad={({ currentTarget }) => {
          setTall(isTall(currentTarget));
          currentTarget.nextElementSibling?.scrollIntoView({ block: "center" });
        }}
        src={src}
      />
      {box && <Highlight box={box} />}
    </span>
  );
};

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

const CopyText = (shown: ShownText): ReactNode => {
  const copy = useAtomSet(useApp().copyText);

  return (
    <div className="sticky top-0 z-1 flex h-0 justify-end">
      <button
        aria-label="Copy text"
        className={`${iconButton} bg-panel m-2`}
        onClick={() => {
          copy(shown);
        }}
        title="Copy text"
        type="button"
      >
        <Copy aria-hidden className="size-[18px]" />
      </button>
    </div>
  );
};

const TextPage = ({
  children,
  copies = null,
  partial,
}: {
  readonly children: ReactNode;
  readonly copies?: string | null;
  readonly partial: boolean;
}): ReactNode => (
  <div className="mx-auto w-full max-w-[900px]">
    <div className="bg-panel rounded-xl">
      {copies !== null && <CopyText partial={partial} text={copies} />}
      <pre
        className={`p-5 font-mono text-[13px]/5 wrap-anywhere whitespace-pre-wrap ${copies === null ? "" : "pr-14 max-[700px]:pr-16"}`}
      >
        {children}
      </pre>
    </div>
    {partial && <PartialNote />}
  </div>
);

const StartOfText = ({
  format,
  version,
}: {
  readonly format: TextFormat;
  readonly version: Version;
}): ReactNode => {
  const app = useApp();
  const result = useAtomValue(app.textPreview(version));
  const partial = version.size > app.textPreviewBytes;

  const text = AsyncResult.match(result, {
    onFailure: () => "This file can’t be shown right now.",
    onInitial: () => "Loading",
    onSuccess: ({ value }) => value,
  });

  const plain = (
    <TextPage
      copies={AsyncResult.isSuccess(result) && version.size > 0 ? text : null}
      partial={partial}
    >
      {version.size === 0 ? "This file is empty." : text}
    </TextPage>
  );

  return format !== "plain" && AsyncResult.isSuccess(result) ? (
    <Formatted
      complete={!partial}
      fallback={plain}
      format={format}
      text={text}
    />
  ) : (
    plain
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
    onFailure: () => <StartOfText format="plain" version={version} />,
    onInitial: () => <TextPage partial={false}>Loading</TextPage>,
    onSuccess: ({ value: { after, before, hit, partial } }) => (
      <TextPage copies={`${before}${hit}${after}`} partial={partial}>
        {before}
        <Mark>{hit}</Mark>
        {after}
      </TextPage>
    ),
  });
};

const Contents = ({
  chosen: { item, version },
  format,
  match,
  page,
  preview,
}: {
  readonly chosen: Chosen;
  readonly format: TextFormat;
  readonly match: Match | null;
  readonly page: number;
  readonly preview: Preview;
}): ReactNode => {
  const { words } = useAtomValue(useApp().contents).search;

  if (preview === "text") {
    return match?.source === "text" ? (
      <TextAroundMatch item={item} version={version} words={words} />
    ) : (
      <StartOfText format={format} version={version} />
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
      fits={preview === "picture" && !match?.box}
      label={
        preview === "pages"
          ? `${nameOf(item, version)}, page ${page}`
          : nameOf(item, version)
      }
      src={src}
    />
  );
};

const formattedNames: Readonly<Record<Exclude<TextFormat, "plain">, string>> = {
  csv: "Table",
  markdown: "Formatted",
  tsv: "Table",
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
  const [asWritten, setAsWritten] = useState(false);

  const format = match?.source === "text" ? "plain" : formatOf(item, version);

  const turn = (by: number) => {
    const next = page + by;

    if (next >= 1 && next <= pages) {
      onPage(next);
    }
  };

  return (
    <Modal
      className="m-auto h-[min(880px,calc(100dvh-64px))] max-h-none w-[min(1120px,calc(100vw-64px))] max-w-none overflow-hidden rounded-xl bg-[#0d0e0f] shadow-[0_16px_64px_#000a] max-[700px]:m-0 max-[700px]:size-full max-[700px]:rounded-none"
      label={nameOf(item, version)}
      onClose={onClose}
    >
      <div
        className="grid h-full grid-rows-[auto_minmax(0,1fr)]"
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
          {format !== "plain" && (
            <span className="bg-panel flex rounded-lg p-0.5">
              {[false, true].map((each) => (
                <button
                  aria-pressed={asWritten === each}
                  className="text-dim aria-pressed:bg-raise aria-pressed:text-ink h-9 rounded-md px-3 font-medium max-[700px]:h-11"
                  key={String(each)}
                  onClick={() => {
                    setAsWritten(each);
                  }}
                  type="button"
                >
                  {each ? "Text" : formattedNames[format]}
                </button>
              ))}
            </span>
          )}
          <DownloadButton
            className="h-10 max-[700px]:hidden"
            item={item}
            version={version}
          />
        </div>
        <div
          className="scroll-thin @container-size flex overflow-auto p-4"
          key={page}
        >
          <Contents
            chosen={chosen}
            format={asWritten ? "plain" : format}
            match={match}
            page={page}
            preview={preview}
          />
        </div>
      </div>
      <Toast />
    </Modal>
  );
};
