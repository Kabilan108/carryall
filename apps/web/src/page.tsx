import type { App } from "@carryall/client/state/app";
import { previewOf } from "@carryall/client/view/files";
import { findItem, isTarget } from "@carryall/client/view/listing";
import {
  useAtom,
  useAtomMount,
  useAtomSet,
  useAtomSubscribe,
  useAtomValue,
} from "@effect/atom-react";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect } from "react";

import { ClashDialog, DropAndPaste, LeaveWarning } from "./adding.tsx";
import { PageBoundary } from "./boundary.tsx";
import { Desktop } from "./desktop.tsx";
import { DeleteDialog } from "./details.tsx";
import { AppContext, useApp, useLayout } from "./hooks.ts";
import { Phone } from "./phone.tsx";
import {
  go,
  goBack,
  leaveClosedItem,
  useRoute,
  useRouteBelowViewer,
} from "./route.ts";
import { Viewer } from "./viewer.tsx";

const Background = (): ReactNode => {
  const app = useApp();
  const route = useRoute();
  const setActive = useAtomSet(app.active);
  const open = useAtomSet(app.openItem);
  useAtomMount(app.polling);
  useAtomMount(app.noticeExpiry);

  useLayoutEffect(() => {
    open({ id: route.id, previewing: route.screen === "view" });
  }, [open, route.id, route.screen]);

  useAtomSubscribe(app.openItem, leaveClosedItem);

  useEffect(() => {
    const update = () => {
      setActive(document.visibilityState === "visible");
    };

    update();
    document.addEventListener("visibilitychange", update);

    return () => {
      document.removeEventListener("visibilitychange", update);
    };
  }, [setActive]);

  return null;
};

const Toast = (): ReactNode => {
  const notice = useAtomValue(useApp().notice);

  return (
    <div
      className="pointer-events-none fixed inset-x-4 bottom-7 z-30 flex justify-center max-[700px]:bottom-44"
      role="status"
    >
      {notice && (
        <span
          className={`text-page max-w-full truncate rounded-lg px-4 py-2.5 font-semibold transition-opacity duration-200 starting:opacity-0 ${notice.tone === "done" ? "bg-ink" : "bg-problem"}`}
        >
          {notice.text}
        </span>
      )}
    </div>
  );
};

const CurrentView = (): ReactNode => {
  const app = useApp();
  const { items, revision } = useAtomValue(app.listing);
  const { places } = useAtomValue(app.contents);
  const { id, page, screen, target } = useRoute();
  const item = findItem(items, id);

  const version = item?.versions.find(
    ({ number }) => number === target?.version
  );

  const viewable =
    item !== null &&
    version !== undefined &&
    previewOf(item, version) !== "none";

  const gone = screen === "view" && revision !== null && !viewable;

  useEffect(() => {
    if (gone) {
      goBack();
    }
  }, [gone]);

  return (
    screen === "view" &&
    viewable && (
      <Viewer
        chosen={{ item, version }}
        match={places.find(isTarget(target))?.match ?? null}
        onClose={goBack}
        onPage={(next) => {
          go({ id, page: next, screen, target }, "replace");
        }}
        page={page ?? 1}
      />
    )
  );
};

const Deleting = (): ReactNode => {
  const { id } = useRoute();

  return (
    <DeleteDialog
      onDeleted={(deleted) => {
        if (deleted === id) {
          goBack();
        }
      }}
    />
  );
};

const Screens = (): ReactNode => {
  const layout = useLayout();
  const base = useRouteBelowViewer();
  const [query, setQuery] = useAtom(useApp().query);
  const searches = base.screen === "search" || base.screen === "match";

  const endSearch = useAtomSet(useApp().endSearch);
  const { places, search } = useAtomValue(useApp().contents);

  useLayoutEffect(() => {
    if (searches || query === "") {
      return;
    }

    if (base.id === null) {
      setQuery("");
    } else {
      endSearch(null);
    }
  }, [base.id, endSearch, query, searches, setQuery]);

  const matchGone =
    base.screen === "match" &&
    base.id === null &&
    !search.pending &&
    !places.some(isTarget(base.target));

  useEffect(() => {
    if (matchGone) {
      goBack();
    }
  }, [matchGone]);

  return layout === "phone" ? (
    <Phone base={base} />
  ) : (
    <Desktop layout={layout} />
  );
};

export const Page = ({ app }: { readonly app: App }): ReactNode => (
  <PageBoundary>
    <AppContext value={app}>
      <Background />
      <Screens />
      <CurrentView />
      <Deleting />
      <ClashDialog />
      <DropAndPaste />
      <LeaveWarning />
      <Toast />
    </AppContext>
  </PageBoundary>
);
