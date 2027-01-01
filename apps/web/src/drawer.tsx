import { versionDate } from "@carryall/client/view/expiry";
import {
  downloadLabel,
  formatOf,
  hasContents,
  nameOf,
  newestFirst,
  previewOf,
  shownVersions,
  typeOf,
  versionAndSize,
} from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import type { ItemId } from "@carryall/contracts/domain";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ChevronDown, Eye, Trash2, X } from "lucide-react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";

import { ContentsList } from "./contents.tsx";
import { iconButton, Modal, quiet, SenderName } from "./controls.tsx";
import {
  DownloadButton,
  FolderNote,
  KeepSwitch,
  Links,
  useTimeAgo,
} from "./details.tsx";
import { DeviceName } from "./filters.tsx";
import { FormattedStart } from "./formatted.tsx";
import { useAfter, useApp, useEscape } from "./hooks.ts";
import { Player } from "./media.tsx";
import { Picture } from "./picture.tsx";
import { viewEntry } from "./route.ts";

const tapSlop = 6;

const flick = 0.5;

const restMillis = 80;

const leaveMillis = 200;

interface Grip {
  readonly at: number;
  readonly from: number;
  readonly inList: boolean;
  readonly moved: boolean;
  readonly speed: number;
  readonly y: number;
}

const DrawerVersions = ({ item, version }: Entry): ReactNode => {
  const app = useApp();
  const now = useAtomValue(app.now);
  const select = useAtomSet(app.selection);
  const ago = useTimeAgo();
  const [showsAll, setShowsAll] = useState(false);
  const versions = newestFirst(item);
  const shown = shownVersions(item, version);

  const close = () => {
    setShowsAll(false);
  };

  return (
    <>
      <div className="mt-2 flex h-11 items-center justify-between">
        <h3 className="font-semibold">Versions</h3>
        {versions.length > shown.length && (
          <button
            className="text-amber h-11 font-semibold"
            onClick={() => {
              setShowsAll(true);
            }}
            type="button"
          >
            See all {versions.length}
          </button>
        )}
      </div>
      <div className="scroll-hidden -mx-4 flex touch-pan-x gap-2 overflow-x-auto px-4 pb-0.5">
        {shown.map((each) => (
          <button
            aria-pressed={each.number === version.number}
            className="bg-raise grid w-28 shrink-0 rounded-lg px-3 py-2.5 text-left aria-pressed:bg-[#43474e]"
            key={each.number}
            onClick={() => {
              select({ id: item.id, version: each.number });
            }}
            type="button"
          >
            <span className="font-semibold">Version {each.number}</span>
            <small className="text-dim text-note">{ago(each.createdAt)}</small>
          </button>
        ))}
      </div>
      {showsAll && (
        <Modal
          className="bg-panel mt-auto mb-0 w-full max-w-none rounded-t-[22px] px-4 pt-2.5 pb-[max(34px,env(safe-area-inset-bottom))]"
          label="All versions"
          onClose={close}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[19px]/[26px] font-semibold">All versions</h2>
            <button
              aria-label="Close"
              className={`${iconButton} text-ink -mr-3`}
              onClick={close}
              type="button"
            >
              <X aria-hidden className="size-5" />
            </button>
          </div>
          <div className="scroll-thin max-h-[60dvh] overflow-y-auto">
            {versions.map((each) => (
              <button
                aria-pressed={each.number === version.number}
                className="group border-line grid h-[50px] w-full grid-cols-[86px_1fr_auto] items-center border-t text-left"
                key={each.number}
                onClick={() => {
                  select({ id: item.id, version: each.number });
                  close();
                }}
                type="button"
              >
                <span className="group-aria-pressed:text-amber font-semibold">
                  Version {each.number}
                </span>
                <span className="text-dim">{ago(each.createdAt)}</span>
                <small className="text-dim text-note">
                  {versionDate(app.place, each, now)}
                </small>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
};

const BigPreview = ({ entry }: { readonly entry: Entry }): ReactNode => {
  const { item, version } = entry;
  const preview = previewOf(item, version);

  if (hasContents(item, version)) {
    return (
      <div className="mb-4 empty:hidden">
        <ContentsList
          fallback={null}
          item={item}
          key={version.number}
          version={version}
        />
      </div>
    );
  }

  if (formatOf(item, version) !== "plain") {
    return (
      <div className="mb-4 empty:hidden">
        <FormattedStart
          fallback={null}
          item={item}
          onView={() => {
            viewEntry(entry);
          }}
          version={version}
        />
      </div>
    );
  }

  if (preview === "audio" || preview === "video") {
    return (
      <Player
        className={
          preview === "video"
            ? "mb-4 max-h-[42dvh] w-full bg-black"
            : "mb-4 w-full"
        }
        item={item}
        kind={preview}
        version={version}
      />
    );
  }

  return (
    preview === "picture" && (
      <button
        aria-label={`View ${nameOf(item, version)}`}
        className="mb-4 block w-full"
        onClick={() => {
          viewEntry(entry);
        }}
        type="button"
      >
        <Picture
          className="min-h-24 w-full"
          imageClassName="mx-auto max-h-[42dvh] w-full object-contain"
          item={item}
          version={version}
        />
      </button>
    )
  );
};

const Details = ({ entry }: { readonly entry: Entry }): ReactNode => {
  const { item, version } = entry;
  const ago = useTimeAgo();

  return (
    <>
      <BigPreview entry={entry} />
      <div className="grid grid-cols-3 gap-3">
        <span className="grid min-w-0">
          <small className="text-dim text-note">From</small>
          <DeviceName name={version.from} />
        </span>
        <span className="grid">
          <small className="text-dim text-note">Added by</small>
          <SenderName addedBy={version.addedBy} />
        </span>
        <span className="grid">
          <small className="text-dim text-note">Added</small>
          {ago(version.createdAt)}
        </span>
      </div>
      {item.versions.length > 1 && <DrawerVersions {...entry} />}
      <Links item={item} version={version} />
      <FolderNote version={version} />
      <div className="mt-4 [&>button]:border-b-0">
        <KeepSwitch item={item} version={version} />
      </div>
    </>
  );
};

const Actions = ({ entry }: { readonly entry: Entry }): ReactNode => {
  const { item, version } = entry;
  const ask = useAtomSet(useApp().deleting);
  const preview = previewOf(item, version);
  const type = typeOf(item, version);

  return (
    <div className="border-line flex shrink-0 gap-2.5 border-t px-4 pt-3 pb-[max(16px,env(safe-area-inset-bottom))]">
      <button
        aria-label="Delete"
        className="bg-danger/12 text-danger hover:bg-danger/20 grid size-12 shrink-0 place-items-center rounded-lg"
        onClick={() => {
          ask({ item, version });
        }}
        type="button"
      >
        <Trash2 aria-hidden className="size-5" />
      </button>
      {(preview === "pages" || preview === "picture" || preview === "text") && (
        <button
          className={`${quiet} flex-1`}
          onClick={() => {
            viewEntry(entry);
          }}
          type="button"
        >
          <Eye aria-hidden className="size-[18px]" />
          View
        </button>
      )}
      <DownloadButton
        className="h-12 flex-1"
        item={item}
        label={
          type === "android" ? "Download and install" : downloadLabel(type)
        }
        version={version}
      />
    </div>
  );
};

const Gone = ({ loading }: { readonly loading: boolean }): ReactNode => (
  <div className="min-h-[52px]">
    <p className="font-semibold">{loading ? "Loading" : "This file is gone"}</p>
    {!loading && (
      <p className="text-dim">It was deleted, or its 14 days ended.</p>
    )}
  </div>
);

const Summary = ({
  entry: { item, version },
  onClose,
  onOpen,
  open,
}: {
  readonly entry: Entry;
  readonly onClose: () => void;
  readonly onOpen: () => void;
  readonly open: boolean;
}): ReactNode => {
  const showsPicture = open && previewOf(item, version) === "picture";

  const about = (
    <>
      {!showsPicture && (
        <Picture className="h-11 w-15" item={item} version={version} />
      )}
      <span className="grid min-w-0">
        <span
          className={`font-semibold ${open ? "line-clamp-2 wrap-anywhere" : "truncate"}`}
        >
          {nameOf(item, version)}
        </span>
        <small className="text-dim text-note truncate">
          {versionAndSize(item, version)}
        </small>
      </span>
    </>
  );

  return (
    <div className="flex min-h-[52px] items-center gap-3">
      {open ? (
        <>
          <h2 className="flex min-w-0 flex-1 items-center gap-3">{about}</h2>
          <button
            aria-label="Close details"
            className={`${iconButton} text-ink -mr-2`}
            onClick={onClose}
            type="button"
          >
            <ChevronDown aria-hidden className="size-5" />
          </button>
        </>
      ) : (
        <>
          <button
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
            onClick={onOpen}
            type="button"
          >
            {about}
          </button>
          <DownloadButton
            className="h-12 px-[18px] [&>svg]:hidden"
            item={item}
            version={version}
          />
        </>
      )}
    </div>
  );
};

interface Pulling {
  readonly by: number | null;
  readonly handlers: Pick<
    ComponentProps<"section">,
    | "onClickCapture"
    | "onPointerCancel"
    | "onPointerDown"
    | "onPointerMove"
    | "onPointerUp"
  >;
}

const usePull = (
  content: RefObject<HTMLElement | null>,
  shown: ItemId | null,
  onLetGo: (distance: number, speed: number) => void
): Pulling => {
  const grip = useRef<Grip | null>(null);
  const suppressesClick = useRef(false);
  const [by, setBy] = useState<number | null>(null);

  const drop = () => {
    grip.current = null;
    setBy(null);
  };

  useEffect(() => {
    const list = content.current;
    let from = { x: 0, y: 0 };

    const begin = ({ touches: [touch] }: TouchEvent) => {
      from = { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
    };

    const claim = (event: TouchEvent) => {
      const [touch] = event.touches;

      if (
        touch &&
        event.cancelable &&
        grip.current !== null &&
        (grip.current.moved ||
          touch.clientY - from.y > Math.abs(touch.clientX - from.x))
      ) {
        event.preventDefault();
      }
    };

    list?.addEventListener("touchstart", begin, { passive: true });
    list?.addEventListener("touchmove", claim, { passive: false });

    return () => {
      list?.removeEventListener("touchstart", begin);
      list?.removeEventListener("touchmove", claim);
    };
  }, [content, shown]);

  return {
    by,
    handlers: {
      onClickCapture: (event) => {
        if (suppressesClick.current && event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      onPointerCancel: drop,
      onPointerDown: ({ button, clientY, pointerId, target, timeStamp }) => {
        const list = content.current;

        const inList =
          target instanceof Element && list?.contains(target) === true;

        suppressesClick.current = false;

        if (
          !(target instanceof Element) ||
          button !== 0 ||
          target.closest("audio, video, dialog, [data-scrolls]") !== null ||
          (inList && (list?.scrollTop ?? 0) > 0)
        ) {
          return;
        }

        target.setPointerCapture(pointerId);

        grip.current = {
          at: timeStamp,
          from: clientY,
          inList,
          moved: false,
          speed: 0,
          y: clientY,
        };
      },
      onPointerMove: ({ clientY, timeStamp }) => {
        const held = grip.current;

        if (held === null) {
          return;
        }

        if (held.inList && !held.moved && clientY < held.from) {
          drop();

          return;
        }

        const moved = held.moved || Math.abs(clientY - held.from) > tapSlop;

        grip.current = {
          at: timeStamp,
          from: held.from,
          inList: held.inList,
          moved,
          speed: (clientY - held.y) / Math.max(1, timeStamp - held.at),
          y: clientY,
        };

        if (moved) {
          suppressesClick.current = true;
          setBy(clientY - held.from);
        }
      },
      onPointerUp: ({ timeStamp }) => {
        const held = grip.current;
        drop();

        if (held?.moved === true) {
          onLetGo(
            held.y - held.from,
            timeStamp - held.at > restMillis ? 0 : held.speed
          );
        }
      },
    },
  };
};

const placeOf = (open: boolean, leaving: boolean): string => {
  if (leaving) {
    return "translate-y-full";
  }

  return open ? "translate-y-0" : "translate-y-[calc(100%-var(--peek))]";
};

export const Drawer = ({
  entry,
  loading,
  onClose,
  onDismiss,
  onOpen,
  open,
  peeks,
}: {
  readonly entry: Entry | null;
  readonly loading: boolean;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
  readonly onOpen: () => void;
  readonly open: boolean;
  readonly peeks: boolean;
}): ReactNode => {
  const content = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const shown = entry?.item.id ?? null;
  const [left, setLeft] = useState<{ readonly id: ItemId | null } | null>(null);
  const leaving = left !== null && left.id === shown;

  if (left !== null && !leaving) {
    setLeft(null);
  }

  const leave = () => {
    setLeft({ id: shown });
  };

  useAfter(leaveMillis, leaving, onDismiss);

  const close = peeks && entry !== null ? onClose : leave;

  useEscape(!leaving, open ? close : leave);

  useEffect(() => {
    if (open) {
      sheet.current?.focus({ preventScroll: true });
    }
  }, [open]);

  const { by, handlers } = usePull(content, shown, (distance, speed) => {
    if (open) {
      if (distance > 90 || (distance > 0 && speed > flick)) {
        close();
      }
    } else if (distance < -50 || (distance < 0 && speed < -flick)) {
      onOpen();
    } else if (distance > 30) {
      leave();
    }
  });

  return (
    <>
      {open && !leaving && (
        <button
          aria-hidden
          className="absolute inset-0 z-10 bg-black/60"
          onClick={close}
          tabIndex={-1}
          type="button"
        />
      )}
      <section
        {...handlers}
        aria-label="Selected file"
        tabIndex={-1}
        className={`bg-panel absolute inset-x-0 bottom-0 flex max-h-[calc(100dvh-48px)] flex-col rounded-t-[18px] border-t border-[#3b3f44] outline-none select-none starting:translate-y-full ${open ? "z-20" : "z-4"} ${by === null ? "transition-[translate] duration-200 ease-out motion-reduce:transition-none" : ""} ${placeOf(open, leaving)}`}
        ref={sheet}
        style={
          by === null
            ? undefined
            : {
                translate: `0 max(0px, calc(${open ? "0px" : "100% - var(--peek)"} + ${by}px))`,
              }
        }
      >
        <div className="shrink-0 touch-none px-4 pb-3">
          <button
            aria-expanded={open}
            aria-label={open ? "Close details" : "Open details"}
            className="relative grid h-6 w-full place-items-center after:absolute after:-top-2.5 after:h-11 after:w-32"
            onClick={open ? close : onOpen}
            type="button"
          >
            <span className="h-1 w-9 rounded-full bg-[#666b72]" />
          </button>
          {entry === null ? (
            <Gone loading={loading} />
          ) : (
            <Summary
              entry={entry}
              onClose={close}
              onOpen={onOpen}
              open={open}
            />
          )}
        </div>
        {entry && (
          <div className="flex min-h-0 flex-col" inert={!open}>
            <div
              className={`scroll-hidden min-h-0 overflow-y-auto px-4 pb-3`}
              key={entry.item.id}
              ref={content}
            >
              <Details entry={entry} />
            </div>
            <Actions entry={entry} />
          </div>
        )}
      </section>
    </>
  );
};
