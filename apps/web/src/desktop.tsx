import type { Chosen } from "@carryall/client/state/app";
import { closeCrop } from "@carryall/client/view/crop";
import { plural } from "@carryall/client/view/days";
import { versionNote } from "@carryall/client/view/expiry";
import {
  formatOf,
  hasContents,
  hasVersions,
  linksOf,
  nameOf,
  newestFirst,
  previewOf,
  sizeOrType,
  typeLabel,
} from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { entryAt } from "@carryall/client/view/listing";
import type { ItemId, Match } from "@carryall/contracts/domain";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { LucideIcon } from "lucide-react";
import { LayoutGrid, Link, List, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";

import { Uploads, useFilePicker } from "./adding.tsx";
import { ContentsList } from "./contents.tsx";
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
  FolderNote,
  KeepSwitch,
  Links,
  useTimeAgo,
} from "./details.tsx";
import { DeviceName, MachineTabs, SenderToggles } from "./filters.tsx";
import { FormattedStart } from "./formatted.tsx";
import type { Layout, ListStyle } from "./hooks.ts";
import { useApp, useEscape, useListStyle } from "./hooks.ts";
import { Days, Placeholder, Trouble, Waiting } from "./list.tsx";
import { Player } from "./media.tsx";
import { MatchPicture, Picture } from "./picture.tsx";
import { Rail } from "./rail.tsx";
import {
  go,
  goBack,
  leaveItemAndSearch,
  listScreen,
  useRoute,
  viewEntry,
} from "./route.ts";

const listStyles: readonly (readonly [ListStyle, LucideIcon, string])[] = [
  ["gallery", LayoutGrid, "Gallery"],
  ["list", List, "List"],
];

const FilterBar = ({
  listStyle,
  onListStyle,
}: {
  readonly listStyle: ListStyle;
  readonly onListStyle: (style: ListStyle) => void;
}): ReactNode => {
  const app = useApp();
  const { total, words } = useAtomValue(app.onScreen);
  const { kept } = useAtomValue(app.filters);

  return (
    <div className="border-line @container flex items-center border-b px-6 max-[1280px]:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap">
        <div
          aria-label="From"
          className="scroll-hidden -mx-1 flex min-w-0 gap-px overflow-x-auto p-1"
          role="group"
        >
          <MachineTabs phone={false} />
        </div>
        <SenderToggles phone={false} />
        {words === "" ? (
          <>
            <span className="text-dim text-note ml-auto hidden truncate pl-4 @5xl:block">
              {kept
                ? "Kept files stay until you delete them"
                : "Files are deleted after 14 days unless you keep them"}
            </span>
            <div
              aria-label="Show as"
              className="ml-auto flex shrink-0 gap-px pl-2 @5xl:ml-0"
              role="group"
            >
              {listStyles.map(([style, Icon, label]) => (
                <button
                  aria-label={label}
                  aria-pressed={listStyle === style}
                  className={`${iconButton} aria-pressed:bg-raise aria-pressed:text-ink size-8 rounded-[7px]`}
                  key={style}
                  onClick={() => {
                    onListStyle(style);
                  }}
                  title={label}
                  type="button"
                >
                  <Icon aria-hidden className="size-[18px]" />
                </button>
              ))}
            </div>
          </>
        ) : (
          <span
            className="text-dim ml-auto hidden pl-4 @3xl:block"
            role="status"
          >
            {plural(total, "result")}, newest first
          </span>
        )}
      </div>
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
  const preview = previewOf(item, version);

  if (preview === "audio" || preview === "video") {
    return (
      <Player
        className={
          preview === "video" ? "max-h-[40dvh] w-full bg-black" : "w-full"
        }
        item={item}
        kind={preview}
        version={version}
      />
    );
  }

  const picture =
    preview === "picture" && !match?.box ? (
      <Picture
        className="min-h-24 w-full"
        imageClassName="mx-auto max-h-[40dvh] w-full object-contain"
        item={item}
        version={version}
      />
    ) : (
      <MatchPicture
        className="h-[168px] w-full"
        hitHeight={closeCrop}
        item={item}
        match={match}
        version={version}
      />
    );

  if (hasContents(item, version)) {
    return (
      <ContentsList
        fallback={picture}
        item={item}
        key={version.number}
        version={version}
      />
    );
  }

  if (preview === "none") {
    return picture;
  }

  const button = (
    <button
      aria-label={`View ${nameOf(item, version)}`}
      className="block w-full rounded-md hover:brightness-110"
      onClick={onView}
      type="button"
    >
      {picture}
    </button>
  );

  return match?.source !== "text" && formatOf(item, version) !== "plain" ? (
    <FormattedStart
      fallback={button}
      item={item}
      onView={onView}
      version={version}
    />
  ) : (
    button
  );
};

const Side = ({
  onClosed,
  onView,
  selected,
}: {
  readonly onClosed: () => void;
  readonly onView: () => void;
  readonly selected: Entry | null;
}): ReactNode => {
  const app = useApp();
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
        {typeLabel(item, version)}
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
          aria-label="Copy link"
          className={iconButton}
          onClick={() => {
            copy(linksOf(item, version, app.origin)[0].url);
          }}
          title="Copy link"
          type="button"
        >
          <Link aria-hidden className="size-[18px]" />
        </button>
      </div>
      <dl className="[&>dt]:text-dim mt-[18px] grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 [&>dd]:text-right">
        <dt>From</dt>
        <dd>
          <DeviceName name={version.from} />
        </dd>
        <dt>Added by</dt>
        <dd>
          <SenderName addedBy={version.addedBy} />
        </dd>
        <dt>Added</dt>
        <dd>{ago(version.createdAt)}</dd>
      </dl>
      <Links item={item} version={version} />
      <FolderNote version={version} />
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
  const shown = useAtomValue(app.onScreen);
  const filters = useAtomValue(app.filters);
  const { places } = useAtomValue(app.contents);
  const selected = entryAt(useAtomValue(app.selected), places, route.target);
  const clearSelection = useAtomSet(app.selection);
  const [query, setQuery] = useAtom(app.query);
  const [picker, chooseFiles] = useFilePicker();
  const scroller = useRef<HTMLDivElement>(null);
  const wide = layout === "wide";
  const drawer = layout === "narrow";

  const [listStyle, setListStyle] = useListStyle();
  const showsItem = route.id !== null && route.screen !== "view";
  const open = selected !== null || showsItem;

  useEffect(() => {
    scroller.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ behavior: "instant", block: "nearest" });
  }, [listStyle]);

  const deselect = () => {
    clearSelection({ id: null, version: null });

    if (route.id !== null) {
      goBack();
    }
  };

  const select = (id: ItemId) => {
    if (id === selected?.item.id) {
      deselect();

      return;
    }

    go(
      { id, screen: listScreen(route.screen) },
      route.id === null ? "push" : "replace"
    );
  };

  useEscape(open && !drawer, deselect);

  const clickAway = useEffectEvent(({ target }: MouseEvent) => {
    if (
      open &&
      !drawer &&
      target instanceof Element &&
      target.isConnected &&
      document.getSelection()?.isCollapsed !== false &&
      target.closest("a, aside, button, dialog, input, label") === null
    ) {
      deselect();
    }
  });

  useEffect(() => {
    const listen = (event: MouseEvent) => {
      clickAway(event);
    };

    document.addEventListener("click", listen);

    return () => {
      document.removeEventListener("click", listen);
    };
  }, []);

  const leaveItem = useEffectEvent(() => {
    clearSelection({ id: null, version: null });
  });

  useLayoutEffect(() => {
    if (route.id === null) {
      leaveItem();
    }
  }, [route.id]);

  const changeQuery = (text: string) => {
    if (route.screen === "list") {
      go({ screen: "search" });
    } else if (route.id !== null && text === "") {
      leaveItemAndSearch();
    } else if (route.id !== null || text === "") {
      goBack();
    }

    clearSelection({ id: null, version: null });
    setQuery(text);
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
      selected={selected}
    />
  );

  const columns = `${wide ? "168px" : "124px"} minmax(0,1fr)`;

  return (
    <div
      className="grid h-dvh grid-rows-[64px_minmax(0,1fr)]"
      style={{ gridTemplateColumns: columns }}
    >
      <header
        className="border-line col-span-full grid items-center border-b"
        style={{
          gridTemplateColumns: `${columns} auto`,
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
      <Rail
        onOpenPlace={() => {
          go({}, "replace");
        }}
        scroller={scroller}
      />
      <main className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[56px_minmax(0,1fr)]">
        <FilterBar listStyle={listStyle} onListStyle={setListStyle} />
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
                gallery={listStyle === "gallery"}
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
        {open && !drawer && (
          <aside
            aria-label="Selected file"
            className={`border-line absolute top-14 right-0 bottom-0 z-10 border-l shadow-[-16px_0_32px_#0006] ${wide ? "w-[368px]" : "w-[324px]"} ${sideBox}`}
          >
            <button
              aria-label="Close"
              className={`-mt-2 -mr-3 mb-1 ml-auto ${iconButton}`}
              onClick={deselect}
              title="Close"
              type="button"
            >
              <X aria-hidden className="size-5" />
            </button>
            {side}
          </aside>
        )}
      </main>
      {drawer && showsItem && (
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
