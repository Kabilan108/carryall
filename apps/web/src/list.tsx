import type { Chosen } from "@carryall/client/state/app";
import { closeCrop } from "@carryall/client/view/crop";
import {
  detailLabel,
  linksOf,
  nameOf,
  previewOf,
  sizeOrType,
  typeNames,
  typeOf,
  versionAndSize,
} from "@carryall/client/view/files";
import type { DayGroup, Entry } from "@carryall/client/view/listing";
import { noFilters } from "@carryall/client/view/listing";
import { markWords, openLabel, whereLabel } from "@carryall/client/view/search";
import type { ItemId, Match } from "@carryall/contracts/domain";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Copy } from "lucide-react";
import type { ReactNode } from "react";

import { iconButton, Marked, primary, quiet, SenderName } from "./controls.tsx";
import { FileAnchor, useTimeAgo } from "./details.tsx";
import { useApp } from "./hooks.ts";
import { MatchPicture, Picture } from "./picture.tsx";

interface ItemProps {
  readonly entry: Entry;
  readonly onSelect: (id: ItemId) => void;
  readonly selected: boolean;
}

const Card = ({
  entry: { item, version },
  onSelect,
  selected,
}: ItemProps): ReactNode => {
  const ago = useTimeAgo();

  return (
    <button
      aria-pressed={selected}
      className="group grid min-w-0 text-left"
      onClick={() => {
        onSelect(item.id);
      }}
      type="button"
    >
      <Picture
        className="outline-amber mb-2.5 h-[140px] outline-offset-3 group-aria-pressed:outline-2"
        item={item}
        version={version}
      />
      <span className="truncate font-semibold">{item.name}</span>
      <span className="text-dim flex justify-between gap-2 text-[13px]/5 whitespace-nowrap">
        <span className="truncate">{versionAndSize(item, version)}</span>
        <span>{ago(version.createdAt)}</span>
      </span>
      <span className="text-dim flex justify-between gap-2 text-[13px]/5 whitespace-nowrap">
        <span className="truncate">{version.from}</span>
        <SenderName addedBy={version.addedBy} />
      </span>
    </button>
  );
};

const columns =
  "grid-cols-[60px_minmax(0,1fr)_84px_72px] @2xl:grid-cols-[60px_minmax(0,1fr)_84px_84px_72px]";

const CopyButton = ({ item, version }: Chosen): ReactNode => {
  const { copyLink, origin } = useApp();
  const copy = useAtomSet(copyLink);

  return (
    <button
      aria-label={`Copy link to ${item.name}`}
      className={iconButton}
      onClick={() => {
        copy(linksOf(item, version, origin)[0].url);
      }}
      type="button"
    >
      <Copy aria-hidden className="size-[18px]" />
    </button>
  );
};

const Row = ({
  entry: { item, version },
  onSelect,
  selected,
  showsKept,
}: ItemProps & { readonly showsKept: boolean }): ReactNode => (
  <div
    className={`border-line hover:bg-panel grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t ${selected ? "bg-panel" : ""}`}
  >
    <button
      aria-pressed={selected}
      className={`group text-dim grid h-15 items-center gap-3 text-left ${columns}`}
      onClick={() => {
        onSelect(item.id);
      }}
      type="button"
    >
      <Picture
        className="outline-amber h-11 w-15 outline-offset-1 group-aria-pressed:outline-2"
        item={item}
        version={version}
      />
      <span className="text-ink grid pl-1">
        <span className="truncate font-semibold">{item.name}</span>
        <small className="text-note text-dim truncate">
          {detailLabel(item, version)}
          {item.kept && showsKept ? ", kept" : ""}
        </small>
      </span>
      <span className="truncate">{version.from}</span>
      <span className="hidden @2xl:block">
        <SenderName addedBy={version.addedBy} />
      </span>
      <span className="text-right">{sizeOrType(item, version)}</span>
    </button>
    <CopyButton item={item} version={version} />
  </div>
);

const Result = ({
  entry,
  onOpen,
  onSelect,
  selected,
  words,
}: ItemProps & {
  readonly onOpen: (entry: Entry) => void;
  readonly words: string;
}): ReactNode => {
  const { copyLink, origin } = useApp();
  const copy = useAtomSet(copyLink);
  const ago = useTimeAgo();
  const { item, match, version } = entry;
  const name = nameOf(item, version);

  return (
    <div className="border-line grid grid-cols-[minmax(0,42%)_minmax(0,1fr)] gap-[22px] border-t py-3.5">
      <button
        aria-label={`Select ${name}`}
        aria-pressed={selected}
        className="group block self-start"
        onClick={() => {
          onSelect(item.id);
        }}
        type="button"
      >
        <MatchPicture
          className="outline-amber h-[158px] outline-offset-2 group-aria-pressed:outline-2"
          hitHeight={closeCrop}
          item={item}
          match={match}
          version={version}
        />
      </button>
      <div className="flex min-w-0 flex-col">
        <button
          className="text-left text-base font-semibold"
          onClick={() => {
            onSelect(item.id);
          }}
          type="button"
        >
          <Marked segments={markWords(name, words)} />
        </button>
        <span className="text-dim flex flex-wrap gap-x-3.5">
          <span>{sizeOrType(item, version)}</span>
          <span>{ago(version.createdAt)}</span>
          <span>{version.from}</span>
          <SenderName addedBy={version.addedBy} />
        </span>
        <p className="mt-3 grid text-base">
          <small className="text-note text-dim">
            {match ? whereLabel(match) : typeNames[typeOf(item, version)]}
          </small>
          {match ? <Excerpt match={match} /> : "Matches the name"}
        </p>
        <span className="mt-auto flex flex-wrap gap-2 pt-2">
          {previewOf(item, version) === "none" ? (
            <FileAnchor className={quiet} item={item} version={version}>
              {openLabel(entry)}
            </FileAnchor>
          ) : (
            <button
              className={quiet}
              onClick={() => {
                onOpen(entry);
              }}
              type="button"
            >
              {openLabel(entry)}
            </button>
          )}
          <button
            className={quiet}
            onClick={() => {
              copy(linksOf(item, version, origin)[0].url);
            }}
            type="button"
          >
            Copy link
          </button>
        </span>
      </div>
    </div>
  );
};

export const Excerpt = ({
  match: { after, before, hit },
}: {
  readonly match: Match;
}): ReactNode => (
  <span className="line-clamp-3 wrap-anywhere">
    {before}
    <mark className="bg-mark text-on-amber rounded-[3px] px-0.5 py-px">
      {hit}
    </mark>
    {after}
  </span>
);

const DayHeading = ({
  group: { name, note },
  labelled,
}: {
  readonly group: DayGroup;
  readonly labelled: boolean;
}): ReactNode => (
  <div className="grid grid-cols-[minmax(0,1fr)_36px] items-baseline gap-3 pt-4 pb-2.5 pointer-coarse:grid-cols-[minmax(0,1fr)_44px]">
    <div
      className={
        labelled
          ? `text-note text-dim grid items-baseline gap-3 ${columns}`
          : "col-span-2"
      }
    >
      <h2
        className={`text-ink flex items-baseline gap-3 text-base font-semibold whitespace-nowrap ${labelled ? "col-span-2" : ""}`}
      >
        {name}
        <small className="text-note text-dim font-normal">{note}</small>
      </h2>
      {labelled && (
        <>
          <span>From</span>
          <span className="hidden @2xl:block">Added by</span>
          <span className="text-right">Size</span>
        </>
      )}
    </div>
  </div>
);

export const Days = ({
  groups,
  kept,
  onOpen,
  onSelect,
  selected,
  words,
}: {
  readonly groups: readonly DayGroup[];
  readonly kept: boolean;
  readonly onOpen: (entry: Entry) => void;
  readonly onSelect: (id: ItemId) => void;
  readonly selected: ItemId | null;
  readonly words: string;
}): ReactNode => {
  const firstRows = groups.find(({ name }) => name !== "Today");

  return groups.map((group) => {
    const asCards = group.name === "Today" && words === "";

    return (
      <section className="pb-4" data-day={group.day} key={group.day}>
        <DayHeading
          group={group}
          labelled={words === "" && group === firstRows}
        />
        {asCards && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(186px,1fr))] gap-x-4 gap-y-5">
            {group.entries.map((entry) => (
              <Card
                entry={entry}
                key={entry.item.id}
                onSelect={onSelect}
                selected={entry.item.id === selected}
              />
            ))}
          </div>
        )}
        {!asCards &&
          group.entries.map((entry) => {
            const row = {
              entry,
              onSelect,
              selected: entry.item.id === selected,
            };

            return words === "" ? (
              <Row {...row} key={entry.item.id} showsKept={!kept} />
            ) : (
              <Result
                {...row}
                key={entry.item.id}
                onOpen={onOpen}
                words={words}
              />
            );
          })}
      </section>
    );
  });
};

export const Waiting = ({
  children,
  waiting,
}: {
  readonly children: ReactNode;
  readonly waiting: boolean;
}): ReactNode => (
  <div aria-busy={waiting}>
    <div className={waiting ? "opacity-50" : ""} inert={waiting}>
      {children}
    </div>
  </div>
);

const message = (title: string, note: string, action: ReactNode) => (
  <div className="grid justify-items-start gap-3.5 py-14">
    <p className="font-semibold wrap-anywhere">{title}</p>
    {note !== "" && <p className="text-dim -mt-3">{note}</p>}
    {action}
  </div>
);

export const Placeholder = ({
  onAdd,
  phone,
}: {
  readonly onAdd: () => void;
  readonly phone: boolean;
}): ReactNode => {
  const app = useApp();
  const listing = useAtomValue(app.listing);
  const { search } = useAtomValue(app.contents);
  const filters = useAtomValue(app.filters);
  const uploading = useAtomValue(app.transfers).length > 0 && !filters.kept;
  const setFilters = useAtomSet(app.filters);
  const retry = useAtomSet(app.retry);
  const filtered = filters.from !== null || filters.addedBy !== null;

  const clearFilters = (
    <button
      className={quiet}
      onClick={() => {
        setFilters(noFilters);
      }}
      type="button"
    >
      Clear filters
    </button>
  );

  if (listing.revision === null) {
    return listing.problem === null
      ? message("Loading files", "", null)
      : message(
          listing.problem,
          "Trying again every few seconds.",
          <button
            className={quiet}
            onClick={() => {
              retry();
            }}
            type="button"
          >
            Try now
          </button>
        );
  }

  if (search.words !== "") {
    if (search.failed) {
      return message("Search isn’t working right now", "", null);
    }

    return search.pending
      ? message("Searching", "", null)
      : message(
          `Nothing found for “${search.words}”`,
          "",
          filtered || filters.kept ? clearFilters : null
        );
  }

  if (filtered) {
    return message("No files match these filters", "", clearFilters);
  }

  if (uploading) {
    return null;
  }

  return filters.kept
    ? message(
        "No kept files",
        "Turn on Keep for a file and it stays until you delete it.",
        null
      )
    : message(
        "Nothing here yet",
        phone
          ? "Files you add show up on all your machines."
          : "Drop files anywhere on this page, or paste a link or text.",
        <button
          className={`${primary} h-10 max-[700px]:h-12`}
          onClick={onAdd}
          type="button"
        >
          Add files
        </button>
      );
};

export const Trouble = (): ReactNode => {
  const app = useApp();
  const { problem, revision } = useAtomValue(app.listing);
  const retry = useAtomSet(app.retry);

  return (
    problem !== null &&
    revision !== null && (
      <div
        className="bg-panel inset-ring-line mt-4 flex items-center justify-between gap-4 rounded-lg px-3 py-2 inset-ring"
        role="status"
      >
        <span>
          {problem}.{" "}
          <span className="text-dim">The list may be out of date.</span>
        </span>
        <button
          className={quiet}
          onClick={() => {
            retry();
          }}
          type="button"
        >
          Try now
        </button>
      </div>
    )
  );
};
