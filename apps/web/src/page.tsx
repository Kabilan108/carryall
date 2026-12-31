import type { App } from "@carryall/client/state/app";
import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";
import { useEffect } from "react";

import { ClashDialog, DropAndPaste } from "./adding.tsx";
import { Desktop } from "./desktop.tsx";
import { AppContext, useApp, useLayout } from "./hooks.ts";
import { Phone } from "./phone.tsx";
import { go, goBack, useRoute } from "./route.ts";
import { Viewer } from "./viewer.tsx";

const Background = (): ReactNode => {
  const app = useApp();
  const route = useRoute();
  const setActive = useAtomSet(app.active);
  const select = useAtomSet(app.selection);
  useAtomMount(app.polling);
  useAtomMount(app.noticeExpiry);

  useEffect(() => {
    select({ id: route.id, version: null });
  }, [route.id, select]);

  useEffect(() => {
    const update = () => {
      setActive(document.visibilityState === "visible");
    };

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
  const selected = useAtomValue(useApp().selected);
  const { at, id, screen } = useRoute();

  return (
    screen === "view" &&
    selected?.item.id === id && (
      <Viewer
        chosen={selected}
        match={selected.match}
        onClose={goBack}
        onPage={(page) => {
          go({ at: page, id, screen }, "replace");
        }}
        page={at ?? 1}
      />
    )
  );
};

const Screens = (): ReactNode => {
  const layout = useLayout();

  return layout === "phone" ? <Phone /> : <Desktop layout={layout} />;
};

export const Page = ({ app }: { readonly app: App }): ReactNode => (
  <AppContext value={app}>
    <Background />
    <Screens />
    <CurrentView />
    <ClashDialog />
    <DropAndPaste />
    <Toast />
  </AppContext>
);
