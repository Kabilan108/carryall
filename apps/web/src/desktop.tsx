import type { Chosen } from "@carryall/client/state/app";
import { closeCrop } from "@carryall/client/view/crop";
import { plural } from "@carryall/client/view/days";
import { versionNote } from "@carryall/client/view/expiry";
import {
  hasVersions,
  linksOf,
  nameOf,
  newestFirst,
  previewOf,
  sizeOrType,
  typeNames,
  typeOf,
} from "@carryall/client/view/files";
import type { Filters } from "@carryall/client/view/listing";
import type { ItemId, Match } from "@carryall/contracts/domain";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, useRef } from "react";

import { Uploads, useFilePicker } from "./adding.tsx";
import {
  iconButton,
  Modal,
  primary,
  quiet,
  SearchField,
  SenderName,
} from "./controls.tsx";
import {
  DeleteButton,
  DownloadButton,
  KeepSwitch,
  Links,
  useTimeAgo,
} from "./details.tsx";
import type { Layout } from "./hooks.ts";
import { useApp } from "./hooks.ts";
import { Days, Placeholder, Trouble, Waiting } from "./list.tsx";
import { MatchPicture } from "./picture.tsx";
import { Rail } from "./rail.tsx";
import { go, useRoute, viewEntry } from "./route.ts";

const senders: readonly (readonly [string, Filters["addedBy"]])[] = [
  ["Anyone", null],
  ["You", "you"],
  ["Agents", "agent"],
];

export const MachineTabs = ({
  className,
}: {
  readonly className: string;
}): ReactNode => {
  const app = useApp();
  const { tabs } = useAtomValue(app.onScreen);
  const [filters, setFilters] = useAtom(app.filters);

  return tabs.map(({ count, from, label }) => (
    <button
      aria-pressed={filters.from === from}
      className={`text-dim shrink-0 font-medium whitespace-nowrap ${className}`}
      key={label}
      onClick={() => {
        setFilters({ ...filters, from });
      }}
      type="button"
    >
      {label} <span className="ml-0.5 font-normal opacity-75">{count}</span>
    </button>
  ));
};

const FilterBar = (): ReactNode => {
  const app = useApp();
  const { total, words } = useAtomValue(app.onScreen);
  const [filters, setFilters] = useAtom(app.filters);

  return (
    <div className="border-line flex items-center gap-[18px] border-b px-6 whitespace-nowrap max-[1280px]:px-4">
      <div
        aria-label="From"
        className="scroll-hidden -mx-1 flex min-w-0 gap-px overflow-x-auto p-1"
        role="group"
      >
        <MachineTabs className="hover:text-ink aria-pressed:bg-raise aria-pressed:text-ink h-8 rounded-[7px] px-[9px] pointer-coarse:h-11" />
      </div>
      <label className="text-dim flex items-center gap-2">
        <span className="min-[1000px]:max-[1279px]:sr-only">Added by</span>
        <select
          className="border-line bg-page text-ink h-8 rounded-[7px] border px-1.5 font-medium pointer-coarse:h-11"
          onChange={({ target }) => {
            setFilters({
              ...filters,
              addedBy: senders[target.selectedIndex]?.[1] ?? null,
            });
          }}
          value={filters.addedBy ?? ""}
        >
          {senders.map(([label, value]) => (
            <option key={label} value={value ?? ""}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <span className="text-dim ml-auto max-[1280px]:hidden" role="status">
        {words === ""
          ? "Newest first"
          : `${plural(total, "result")}, newest first`}
      </span>
    </div>
  );
};

const Versions = ({ item, version }: Chosen): ReactNode => {
  const app = useApp();
  const now = useAtomValue(app.now);
  const select = useAtomSet(app.selection);
  const ago = useTimeAgo();

  return (
    <>
      <h3 className="mt-4 mb-2 font-semibold">Versions</h3>
      <div className="scroll-thin -mx-0.5 max-h-[136px] overflow-y-auto p-0.5">
        {newestFirst(item).map((each) => (
          <button
            aria-pressed={each.number === version.number}
            className="text-dim hover:bg-raise aria-pressed:bg-raise grid h-[33px] w-full grid-cols-[104px_minmax(0,1fr)_auto] items-center rounded-md px-2.5 text-left pointer-coarse:h-11"
            key={each.number}
            onClick={() => {
              select({ id: item.id, version: each.number });
            }}
            type="button"
          >
            <span className="text-ink font-medium">Version {each.number}</span>
            <span>{ago(each.createdAt)}</span>
            <small className="text-note">
              {versionNote(app.place, each, now)}
            </small>
          </button>
        ))}
      </div>
    </>
  );
};

const Hero = ({
  item,
  match,
  onView,
  version,
}: Chosen & {
  readonly match: Match | null;
  readonly onView: () => void;
}): ReactNode => {
  const picture = (
    <MatchPicture
      className="h-[168px] w-full"
      hitHeight={closeCrop}
      item={item}
      match={match}
      version={version}
    />
  );

  return previewOf(item, version) === "none" ? (
    picture
  ) : (
    <button
      aria-label={`View ${nameOf(item, version)}`}
      className="block w-full rounded-md hover:brightness-110"
      onClick={onView}
      type="button"
    >
      {picture}
    </button>
  );
};

const Side = ({
  onClosed,
  onView,
}: {
  readonly onClosed: () => void;
  readonly onView: () => void;
}): ReactNode => {
  const app = useApp();
  const selected = useAtomValue(app.panel);
  const listing = useAtomValue(app.listing);
  const open = useAtomValue(app.openItem);
  const copy = useAtomSet(app.copyLink);
  const ago = useTimeAgo();

  if (selected === null) {
    return open !== null && listing.revision !== null ? (
      <div className="grid justify-items-start gap-3.5">
        <p className="font-semibold">This file is gone</p>
        <p className="text-dim -mt-3">It was deleted, or its 14 days ended.</p>
        <button className={quiet} onClick={onClosed} type="button">
          Show recent files
        </button>
      </div>
    ) : null;
  }

  const { item, version } = selected;

  return (
    <Fragment key={item.id}>
      <Hero {...selected} onView={onView} />
      <h2 className="mt-3.5 text-lg/6 font-semibold wrap-anywhere">
        {nameOf(item, version)}
      </h2>
      <p className="text-dim">
        {typeNames[typeOf(item, version)]}
        {item.kind === "link" ? "" : `, ${sizeOrType(item, version)}`}
        {hasVersions(item) ? `, version ${version.number}` : ""}
      </p>
      <div className="mt-3.5 flex gap-2">
        <DownloadButton
          className="h-9 flex-1 pointer-coarse:h-11"
          item={item}
          label="Download"
          version={version}
        />
        <button
          className={`${quiet} px-[11px]`}
          onClick={() => {
            copy(linksOf(item, version, app.origin)[0].url);
          }}
          type="button"
        >
          Copy link
        </button>
      </div>
      <dl className="[&>dt]:text-dim mt-[18px] grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 [&>dd]:text-right">
        <dt>From</dt>
        <dd>{version.from}</dd>
        <dt>Added by</dt>
        <dd>
          <SenderName addedBy={version.addedBy} />
        </dd>
        <dt>Added</dt>
        <dd>{ago(version.createdAt)}</dd>
      </dl>
      <h3 className="mt-[18px] mb-2 font-semibold">Links</h3>
      <Links item={item} version={version} />
      {item.versions.length > 1 && <Versions item={item} version={version} />}
      <div className="mt-[18px]">
        <KeepSwitch item={item} version={version} />
      </div>
      <DeleteButton item={item} version={version} />
    </Fragment>
  );
};

const sideBox = "overflow-y-auto bg-panel px-6 pt-5 pb-8 scroll-thin";

export const Desktop = ({
  layout,
}: {
  readonly layout: Exclude<Layout, "phone">;
}): ReactNode => {
  const app = useApp();
  const route = useRoute();
  const { search } = useAtomValue(app.contents);
  const shown = useAtomValue(app.onScreen);
  const filters = useAtomValue(app.filters);
  const selected = useAtomValue(app.selected);
  const clearSelection = useAtomSet(app.selection);
  const [query, setQuery] = useAtom(app.query);
  const [picker, chooseFiles] = useFilePicker();
  const scroller = useRef<HTMLDivElement>(null);
  const wide = layout === "wide";
  const drawer = layout === "narrow";

  const select = (id: ItemId) => {
    go({ id }, route.id === null ? "push" : "replace");
  };

  const deselect = () => {
    clearSelection({ id: null, version: null });

    if (route.id !== null) {
      go({}, "replace");
    }
  };

  const changeQuery = (text: string) => {
    setQuery(text);
    deselect();
    scroller.current?.scrollTo({ behavior: "instant", top: 0 });
  };

  const side = (
    <Side
      onClosed={deselect}
      onView={() => {
        if (selected) {
          viewEntry(selected);
        }
      }}
    />
  );

  const sideWidth = wide ? "368px" : "324px";
  const columns = `${wide ? "168px" : "124px"} minmax(0,1fr)`;

  return (
    <div
      className="grid h-dvh grid-rows-[64px_minmax(0,1fr)]"
      style={{
        gridTemplateColumns: drawer ? columns : `${columns} ${sideWidth}`,
      }}
    >
      <header
        className="border-line col-span-full grid items-center border-b"
        style={{
          gridTemplateColumns: `${columns} ${drawer ? "auto" : sideWidth}`,
        }}
      >
        <h1 className="pl-7 text-lg font-bold max-[1280px]:pl-4">Carryall</h1>
        <SearchField
          className="bg-panel mx-6 h-10 max-[1280px]:mx-4 pointer-coarse:h-11"
          onChange={changeQuery}
          onClear={
            query === ""
              ? null
              : () => {
                  changeQuery("");
                }
          }
          value={query}
        />
        <button
          className={`${primary} mr-6 h-10 justify-self-end max-[1280px]:mr-4 pointer-coarse:h-11`}
          onClick={chooseFiles}
          type="button"
        >
          <Plus aria-hidden className="size-[18px]" />
          Add files
        </button>
        {picker}
      </header>
      <Rail dots={wide ? 6 : 3} onOpenPlace={deselect} scroller={scroller} />
      <main className="grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[56px_minmax(0,1fr)]">
        <FilterBar />
        <div
          className="scroll-thin @container relative overflow-y-auto px-6 motion-safe:scroll-smooth max-[1280px]:px-4"
          key={`${filters.kept} ${filters.from} ${filters.addedBy}`}
          ref={scroller}
          tabIndex={-1}
        >
          <Trouble />
          <Uploads phone={false} />
          <Waiting waiting={shown.waiting}>
            {shown.groups.length === 0 ? (
              <Placeholder onAdd={chooseFiles} phone={false} />
            ) : (
              <Days
                groups={shown.groups}
                kept={filters.kept}
                onOpen={viewEntry}
                onSelect={select}
                selected={drawer ? route.id : (selected?.item.id ?? null)}
                words={shown.words}
              />
            )}
          </Waiting>
          {shown.groups.length > 1 && <div className="h-[calc(100%-160px)]" />}
        </div>
      </main>
      {!drawer && (
        <aside
          aria-label="Selected file"
          className={`border-line border-l ${sideBox}`}
        >
          <Waiting waiting={search.pending}>{side}</Waiting>
        </aside>
      )}
      {drawer && route.id !== null && (
        <Modal
          className={`mr-0 ml-auto h-dvh max-h-none w-[368px] max-w-none ${sideBox}`}
          label="Selected file"
          onClose={deselect}
        >
          <button
            aria-label="Close"
            className={`-mt-3 -mr-3 mb-1 ml-auto ${iconButton}`}
            onClick={deselect}
            type="button"
          >
            <X aria-hidden className="size-5" />
          </button>
          {side}
        </Modal>
      )}
    </div>
  );
};
