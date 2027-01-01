import { closeCrop, wideCrop } from "@carryall/client/view/crop";
import { plural } from "@carryall/client/view/days";
import { nameOf, shorten } from "@carryall/client/view/files";
import type { Entry, Target } from "@carryall/client/view/listing";
import { isTarget, targetOf } from "@carryall/client/view/listing";
import { markWords, whereLabel } from "@carryall/client/view/search";
import type { ItemId } from "@carryall/contracts/domain";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { ArrowLeft, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useEffectEvent, useLayoutEffect, useRef } from "react";

import { Uploads, useFilePicker } from "./adding.tsx";
import {
  iconButton,
  Marked,
  primary,
  quiet,
  SearchField,
  SenderName,
} from "./controls.tsx";
import { useTimeAgo } from "./details.tsx";
import { Drawer } from "./drawer.tsx";
import { FastScroll } from "./fast-scroll.tsx";
import { DeviceName, MachineTabs, SenderToggles } from "./filters.tsx";
import { useApp } from "./hooks.ts";
import { Excerpt, Placeholder, Trouble, Waiting } from "./list.tsx";
import { MatchPicture, Picture } from "./picture.tsx";
import type { Route } from "./route.ts";
import { go, goBack, viewEntry } from "./route.ts";

const Chips = (): ReactNode => (
  <div className="flex items-center gap-2 pt-1 pb-2">
    <div
      aria-label="From"
      className="scroll-hidden -ml-4 flex min-w-0 flex-1 gap-1.5 overflow-x-auto pl-4"
      role="group"
    >
      <MachineTabs phone />
    </div>
    <SenderToggles phone />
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
    aria-label={nameOf(item, version)}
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
      {shorten(nameOf(item, version), 16)}
    </span>
    <small className="text-dim truncate text-[13px]/[21px]">
      <DeviceName name={version.from} />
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
        <section data-day={day} key={day}>
          <h2 className="bg-page sticky top-0 z-2 py-[9px] font-semibold">
            {name}
          </h2>
          <div className="grid grid-cols-3 gap-x-2.5 gap-y-3.5 pt-1 pb-3">
            {entries.map((entry) => (
              <Tile
                entry={entry}
                key={entry.item.id}
                onPick={(id) => {
                  select({
                    id: id === selected?.item.id ? null : id,
                    version: null,
                  });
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
        <DeviceName name={version.from} />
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
                    ? { id: entry.item.id, screen: "search" }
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
            go({ id: item.id, screen: "match", target });
          }}
          type="button"
        >
          File details
        </button>
      </div>
    </>
  );
};

export const Phone = ({ base }: { readonly base: Route }): ReactNode => {
  const app = useApp();
  const selected = useAtomValue(app.selected);
  const clearSelection = useAtomSet(app.selection);
  const { places } = useAtomValue(app.contents);
  const { rail } = useAtomValue(app.onScreen);
  const { revision } = useAtomValue(app.listing);
  const [query, setQuery] = useAtom(app.query);
  const [picker, chooseFiles] = useFilePicker();
  const home = useRef<HTMLElement>(null);

  const open = base.id !== null;
  const showsMatch = base.screen === "match";
  const showsSearch = base.screen === "search";
  const showsHome = !showsMatch && !showsSearch;
  const peeking = showsHome && selected !== null;

  const matched = places.find(
    (place) =>
      isTarget(base.target)(place) &&
      place.item.id === selected?.item.id &&
      place.version.number === selected.version.number
  );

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

  const dismiss = useEffectEvent(() => {
    clearSelection({ id: null, version: null });

    if (open) {
      goBack();
    }
  });

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top)] text-[15px]/[21px] [--peek:calc(144px+max(16px,env(safe-area-inset-bottom)))]">
      <div className="relative min-h-0 flex-1" hidden={!showsHome} inert={open}>
        <main
          className={`scroll-hidden relative h-full overflow-y-auto px-4 ${peeking ? "pb-[88px]" : ""}`}
          ref={home}
        >
          <Home onAdd={chooseFiles} />
        </main>
        <FastScroll days={rail} scroller={home} />
      </div>
      <main
        className="scroll-hidden min-h-0 flex-1 overflow-y-auto px-4"
        hidden={!showsSearch}
        inert={open}
      >
        <SearchScreen onAdd={chooseFiles} />
      </main>
      {showsMatch && (
        <main
          className="scroll-hidden min-h-0 flex-1 overflow-y-auto px-4"
          inert={open}
        >
          <Uploads phone />
          <MatchScreen key={JSON.stringify(base.target)} target={base.target} />
        </main>
      )}
      {(peeking || open) && (
        <Drawer
          entry={matched ?? selected}
          key={showsHome ? "home" : "results"}
          loading={revision === null}
          onClose={goBack}
          onDismiss={dismiss}
          onOpen={() => {
            if (selected) {
              go({ id: selected.item.id });
            }
          }}
          open={open}
          peeks={showsHome}
        />
      )}
      {!showsMatch && (
        <section
          aria-label="Search and add files"
          className={`bg-panel z-5 flex gap-2.5 px-4 pt-2 pb-[max(16px,env(safe-area-inset-bottom))] ${peeking ? "" : "border-line border-t"}`}
          inert={open}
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
        </section>
      )}
      {picker}
    </div>
  );
};
