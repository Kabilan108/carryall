import type { Chosen } from "@carryall/client/state/app";
import { closeCrop, wideCrop } from "@carryall/client/view/crop";
import { plural } from "@carryall/client/view/days";
import { versionDate } from "@carryall/client/view/expiry";
import {
  downloadLabel,
  nameOf,
  newestFirst,
  previewOf,
  shorten,
  typeOf,
  versionAndSize,
} from "@carryall/client/view/files";
import type { Entry, Target } from "@carryall/client/view/listing";
import { entryOf, isTarget, targetOf } from "@carryall/client/view/listing";
import { markWords, whereLabel } from "@carryall/client/view/search";
import type { ItemId } from "@carryall/contracts/domain";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { ArrowLeft, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";

import { Uploads, useFilePicker } from "./adding.tsx";
import {
  iconButton,
  Marked,
  Modal,
  primary,
  quiet,
  SearchField,
  SenderName,
} from "./controls.tsx";
import { MachineTabs } from "./desktop.tsx";
import {
  DeleteButton,
  DownloadButton,
  KeepSwitch,
  Links,
  useTimeAgo,
} from "./details.tsx";
import { useApp } from "./hooks.ts";
import { Excerpt, Placeholder, Trouble, Waiting } from "./list.tsx";
import { MatchPicture, Picture } from "./picture.tsx";
import { go, goBack, useRoute, viewEntry } from "./route.ts";

const pullToOpen = 50;

const Chips = (): ReactNode => (
  <div
    aria-label="From"
    className="scroll-hidden -mx-4 flex gap-1.5 overflow-x-auto px-4 pt-1 pb-2"
    role="group"
  >
    <MachineTabs className="bg-panel aria-pressed:bg-ink aria-pressed:text-page h-11 rounded-[7px] px-[13px]" />
  </div>
);

const Tile = ({
  entry: { item, version },
  onPick,
  picked,
}: {
  readonly entry: Entry;
  readonly onPick: (id: ItemId) => void;
  readonly picked: boolean;
}): ReactNode => (
  <button
    aria-label={item.name}
    aria-pressed={picked}
    className="group grid min-w-0 content-start text-left"
    onClick={() => {
      onPick(item.id);
    }}
    type="button"
  >
    <Picture
      className="outline-amber mb-1.5 h-[82px] outline-offset-2 group-aria-pressed:outline-2"
      item={item}
      version={version}
    />
    <span className="text-note overflow-hidden font-medium whitespace-nowrap">
      {shorten(item.name, 16)}
    </span>
    <small className="text-dim truncate text-[13px]/[21px]">
      {version.from}
    </small>
  </button>
);

const Home = ({ onAdd }: { readonly onAdd: () => void }): ReactNode => {
  const app = useApp();
  const { groups } = useAtomValue(app.contents);
  const [kept, openPlace] = useAtom(app.openPlace);
  const selected = useAtomValue(app.selected);
  const select = useAtomSet(app.selection);

  return (
    <>
      <div className="flex items-baseline justify-between pt-2.5 pb-1.5">
        <h1 className="text-2xl font-semibold">Carryall</h1>
        <span aria-label="View" className="flex gap-0.5" role="group">
          {[false, true].map((each) => (
            <button
              aria-pressed={kept === each}
              className="text-dim aria-pressed:bg-raise aria-pressed:text-ink h-11 rounded-lg px-3 font-medium"
              key={String(each)}
              onClick={() => {
                openPlace(each);
              }}
              type="button"
            >
              {each ? "Kept" : "Recent"}
            </button>
          ))}
        </span>
      </div>
      <Chips />
      <Trouble />
      <Uploads phone />
      {groups.length === 0 && <Placeholder onAdd={onAdd} phone />}
      {groups.map(({ day, entries, name }) => (
        <section key={day}>
          <h2 className="bg-page sticky top-0 z-2 py-[9px] font-semibold">
            {name}
          </h2>
          <div className="grid grid-cols-3 gap-x-2.5 gap-y-3.5 pt-1 pb-3">
            {entries.map((entry) => (
              <Tile
                entry={entry}
                key={entry.item.id}
                onPick={(id) => {
                  select({ id, version: null });
                }}
                picked={entry.item.id === selected?.item.id}
              />
            ))}
          </div>
        </section>
      ))}
    </>
  );
};

const BottomPanel = ({
  chosen: { item, version },
}: {
  readonly chosen: Chosen;
}): ReactNode => {
  const [pull, setPull] = useState<number | null>(null);
  const from = useRef(0);
  const dragged = useRef(false);

  const open = () => {
    go({ id: item.id });
  };

  return (
    <div
      className="bg-panel touch-none rounded-t-[18px] border-t border-[#3b3f44] px-4"
      onClickCapture={(event) => {
        if (dragged.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onPointerCancel={() => {
        setPull(null);
      }}
      onPointerDown={({ clientY, pointerId, target }) => {
        if (target instanceof Element) {
          target.setPointerCapture(pointerId);
        }

        from.current = clientY;
        dragged.current = false;
        setPull(0);
      }}
      onPointerMove={({ clientY }) => {
        if (pull === null) {
          return;
        }

        const distance = from.current - clientY;
        dragged.current ||= Math.abs(distance) > 6;

        setPull(Math.min(Math.max(0, distance), 420));
      }}
      onPointerUp={() => {
        setPull(null);

        if ((pull ?? 0) > pullToOpen) {
          open();
        }
      }}
      role="presentation"
      style={{ paddingBottom: 12 + (pull ?? 0) }}
    >
      <button
        aria-label={`Open ${nameOf(item, version)}`}
        className="relative grid h-6 w-full place-items-center after:absolute after:-top-2.5 after:h-11 after:w-32"
        onClick={open}
        type="button"
      >
        <span className="h-1 w-9 rounded-full bg-[#666b72]" />
      </button>
      <div className="flex items-center gap-3">
        <button
          className="flex h-[52px] min-w-0 flex-1 items-center gap-3 text-left"
          onClick={open}
          type="button"
        >
          <Picture className="h-11 w-15" item={item} version={version} />
          <span className="grid min-w-0">
            <span className="truncate font-semibold">
              {shorten(nameOf(item, version), 24)}
            </span>
            <small className="text-dim text-note truncate">
              {versionAndSize(item, version)}
            </small>
          </span>
        </button>
        <DownloadButton
          className="h-12 px-[18px] [&>svg]:hidden"
          item={item}
          version={version}
        />
      </div>
    </div>
  );
};

const PhoneResult = ({
  entry: { item, match, version },
  onOpen,
  words,
}: {
  readonly entry: Entry;
  readonly onOpen: () => void;
  readonly words: string;
}): ReactNode => {
  const ago = useTimeAgo();

  return (
    <button
      className="border-line grid w-full border-t py-3.5 text-left first-of-type:border-0"
      onClick={onOpen}
      type="button"
    >
      <MatchPicture
        className="mb-2.5 h-[116px] w-full"
        hitHeight={closeCrop}
        item={item}
        match={match}
        version={version}
      />
      <span className="text-base/[22px] font-semibold">
        <Marked segments={markWords(nameOf(item, version), words)} />
      </span>
      {match && (
        <span className="my-0.5 grid">
          <small className="text-dim text-note">{whereLabel(match)}</small>
          <Excerpt match={match} />
        </span>
      )}
      <span className="text-dim mt-0.5 flex gap-3.5 text-sm">
        <span>{ago(version.createdAt)}</span>
        <span>{version.from}</span>
        <SenderName addedBy={version.addedBy} />
      </span>
    </button>
  );
};

export const SearchScreen = ({
  onAdd,
}: {
  readonly onAdd: () => void;
}): ReactNode => {
  const app = useApp();

  const { search } = useAtomValue(app.contents);
  const shown = useAtomValue(app.onScreen);
  const waiting = shown.waiting && shown.words !== "";
  const groups = shown.waiting && !waiting ? [] : shown.groups;

  if (search.words === "") {
    return (
      <>
        <h1 className="pt-2.5 pb-1.5 text-2xl font-semibold">Search</h1>
        <p className="text-dim text-base/6">
          Finds names, and text in files, images and PDFs.
        </p>
        <Uploads phone />
      </>
    );
  }

  return (
    <>
      <div className="text-dim flex items-baseline justify-between pt-2.5 pb-1.5">
        <h1 className="text-ink text-2xl font-semibold" role="status">
          {search.pending && !waiting
            ? "Searching"
            : plural(shown.total, "result")}
        </h1>
        <span>Newest first</span>
      </div>
      <Chips />
      <Uploads phone />
      {groups.length === 0 && <Placeholder onAdd={onAdd} phone />}
      <Waiting waiting={waiting}>
        {groups
          .flatMap(({ entries }) => entries)
          .map((entry) => (
            <PhoneResult
              entry={entry}
              key={entry.item.id}
              onOpen={() => {
                go(
                  entry.match === null
                    ? { id: entry.item.id }
                    : { screen: "match", target: targetOf(entry) }
                );
              }}
              words={shown.words}
            />
          ))}
      </Waiting>
    </>
  );
};

const BackButton = (): ReactNode => (
  <button
    aria-label="Back"
    className={`${iconButton} text-ink -ml-2.5`}
    onClick={goBack}
    type="button"
  >
    <ArrowLeft aria-hidden className="size-5" />
  </button>
);

const MatchScreen = ({
  target,
}: {
  readonly target: Target | null;
}): ReactNode => {
  const { places } = useAtomValue(useApp().contents);
  const at = places.findIndex(isTarget(target));
  const place = places[at];

  if (!place?.match) {
    return (
      <div className="flex h-13 items-center gap-1">
        <BackButton />
        This match is gone
      </div>
    );
  }

  const { item, match, version } = place;

  const step = (by: number) => {
    const next = places[at + by];

    if (next) {
      go({ screen: "match", target: targetOf(next) }, "replace");
    }
  };

  return (
    <>
      <div className="flex h-13 items-center gap-1">
        <BackButton />
        <h1 className="truncate font-semibold">
          {shorten(nameOf(item, version), 26)}
        </h1>
      </div>
      <button
        aria-label={`View ${nameOf(item, version)}`}
        className="-mx-4 block w-[calc(100%+32px)]"
        onClick={() => {
          viewEntry(place);
        }}
        type="button"
      >
        <MatchPicture
          className={`w-full rounded-none ${match.box ? "h-[min(444px,52dvh)]" : "h-[200px]"}`}
          hitHeight={wideCrop}
          item={item}
          match={match}
          version={version}
        />
      </button>
      <div className="pt-4">
        <small className="text-dim text-note">{whereLabel(match)}</small>
        <p className="text-[17px]/6">
          <Excerpt match={match} />
        </p>
        <div className="text-dim mt-3.5 flex items-center justify-between">
          <button
            className={quiet}
            disabled={at === 0}
            onClick={() => {
              step(-1);
            }}
            type="button"
          >
            Previous
          </button>
          <span aria-live="polite">
            {at + 1} of {places.length}
          </span>
          <button
            className={quiet}
            disabled={at === places.length - 1}
            onClick={() => {
              step(1);
            }}
            type="button"
          >
            Next
          </button>
        </div>
        <button
          className={`${primary} my-3.5 h-13 w-full text-base`}
          onClick={() => {
            go({ id: item.id });
          }}
          type="button"
        >
          File details
        </button>
      </div>
    </>
  );
};

const PhoneVersions = ({ item, version }: Chosen): ReactNode => {
  const app = useApp();
  const now = useAtomValue(app.now);
  const select = useAtomSet(app.selection);
  const ago = useTimeAgo();
  const [showsAll, setShowsAll] = useState(false);
  const versions = newestFirst(item);

  const close = () => {
    setShowsAll(false);
  };

  return (
    <>
      <div className="mt-2 flex items-center justify-between">
        <h2 className="font-semibold">Versions</h2>
        <button
          className="text-amber h-11 font-semibold"
          onClick={() => {
            setShowsAll(true);
          }}
          type="button"
        >
          See all {versions.length}
        </button>
      </div>
      <div className="scroll-hidden -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5">
        {versions.map((each) => (
          <button
            aria-pressed={each.number === version.number}
            className="bg-panel grid w-28 shrink-0 rounded-lg px-3 py-2.5 text-left aria-pressed:bg-[#3a3d43]"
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

const FileScreen = (): ReactNode => {
  const app = useApp();
  const selected = useAtomValue(app.selected);
  const { revision } = useAtomValue(app.listing);
  const ago = useTimeAgo();

  if (selected === null) {
    return (
      <>
        <div className="flex h-13 items-center">
          <BackButton />
        </div>
        <p className="font-semibold">
          {revision === null ? "Loading" : "This file is gone"}
        </p>
        {revision !== null && (
          <p className="text-dim">It was deleted, or its 14 days ended.</p>
        )}
      </>
    );
  }

  const { item, version } = selected;
  const type = typeOf(item, version);

  const picture = (
    <Picture className="h-15 w-20" item={item} version={version} />
  );

  return (
    <div className="motion-safe:animate-rise pb-11" key={item.id}>
      <div className="flex h-13 items-center">
        <BackButton />
      </div>
      <div className="flex items-center gap-3.5">
        {previewOf(item, version) === "none" ? (
          picture
        ) : (
          <button
            aria-label={`View ${nameOf(item, version)}`}
            className="shrink-0"
            onClick={() => {
              viewEntry(entryOf(item, version));
            }}
            type="button"
          >
            {picture}
          </button>
        )}
        <div className="min-w-0">
          <h1 className="text-[19px]/[26px] font-semibold wrap-anywhere">
            {shorten(nameOf(item, version), 40)}
          </h1>
          <p className="text-dim">
            {versionAndSize(item, version)}, {ago(version.createdAt)}
          </p>
        </div>
      </div>
      <div className="mt-3.5 grid grid-cols-2">
        <span className="grid">
          <small className="text-dim text-note">From</small>
          {version.from}
        </span>
        <span className="grid">
          <small className="text-dim text-note">Added by</small>
          <SenderName addedBy={version.addedBy} />
        </span>
      </div>
      <DownloadButton
        className="mt-3.5 h-12"
        item={item}
        label={
          type === "android" ? "Download and install" : downloadLabel(type)
        }
        version={version}
      />
      {item.versions.length > 1 && (
        <PhoneVersions item={item} version={version} />
      )}
      <h2 className="mt-[18px] mb-2 font-semibold">Links</h2>
      <Links item={item} version={version} />
      <div className="mt-4">
        <KeepSwitch item={item} version={version} />
      </div>
      <DeleteButton item={item} version={version} />
    </div>
  );
};

export const Phone = (): ReactNode => {
  const app = useApp();
  const route = useRoute();
  const selected = useAtomValue(app.selected);
  const [query, setQuery] = useAtom(app.query);
  const [picker, chooseFiles] = useFilePicker();
  const showsFile = route.id !== null;
  const showsMatch = !showsFile && route.screen === "match";
  const showsSearch = !showsFile && route.screen === "search";
  const showsHome = !showsFile && !showsMatch && !showsSearch;

  useLayoutEffect(() => {
    if (showsHome && query !== "") {
      setQuery("");
    }
  }, [query, setQuery, showsHome]);

  const openSearch = () => {
    if (showsHome) {
      go({ screen: "search" });
    }
  };

  return (
    <div className="flex h-dvh flex-col pt-[env(safe-area-inset-top)] text-[15px]/[21px]">
      <main
        className="scroll-hidden min-h-0 flex-1 overflow-y-auto px-4"
        hidden={!showsHome}
      >
        <Home onAdd={chooseFiles} />
      </main>
      <main
        className="scroll-hidden min-h-0 flex-1 overflow-y-auto px-4"
        hidden={!showsSearch}
      >
        <SearchScreen onAdd={chooseFiles} />
      </main>
      {(showsFile || showsMatch) && (
        <main className="scroll-hidden min-h-0 flex-1 overflow-y-auto px-4">
          <Uploads phone />
          {showsFile ? (
            <FileScreen key={route.id} />
          ) : (
            <MatchScreen
              key={JSON.stringify(route.target)}
              target={route.target}
            />
          )}
        </main>
      )}
      {showsHome && selected && (
        <BottomPanel chosen={selected} key={selected.item.id} />
      )}
      {(showsHome || showsSearch) && (
        <div
          className={`bg-panel flex gap-2.5 px-4 pt-2 pb-[max(16px,env(safe-area-inset-bottom))] ${showsSearch || !selected ? "border-line border-t" : ""}`}
        >
          <SearchField
            className="bg-page h-12 min-w-0 flex-1"
            onChange={(text) => {
              openSearch();
              setQuery(text);
            }}
            onClear={
              showsSearch
                ? () => {
                    setQuery("");
                    goBack();
                  }
                : null
            }
            onFocus={openSearch}
            value={query}
          />
          <button
            aria-label="Add files"
            className={`${iconButton} bg-raise text-ink`}
            onClick={chooseFiles}
            type="button"
          >
            <Plus aria-hidden className="size-5" />
          </button>
        </div>
      )}
      {picker}
    </div>
  );
};
