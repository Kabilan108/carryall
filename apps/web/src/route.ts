import type { Entry, Target } from "@carryall/client/view/listing";
import { targetOf } from "@carryall/client/view/listing";
import { ItemId } from "@carryall/contracts/domain";
import { itemPath } from "@carryall/contracts/routes";
import { Option, Schema } from "effect";
import { useState, useSyncExternalStore } from "react";

const Saved = Schema.Struct({
  page: Schema.NullOr(Schema.Int),
  screen: Schema.Literals(["list", "search", "match", "view"]),
  target: Schema.NullOr(
    Schema.Struct({
      item: ItemId,
      place: Schema.NullOr(Schema.Int),
      version: Schema.Int,
    })
  ),
});

export interface Route {
  readonly id: ItemId | null;
  readonly page: number | null;
  readonly screen: typeof Saved.Type.screen;
  readonly target: Target | null;
}

export const home: Route = {
  id: null,
  page: null,
  screen: "list",
  target: null,
};

const readEntry = Schema.decodeUnknownOption(Saved);

const read = (): Route => {
  const [, id] = /^\/i\/(?<id>[\w-]+)$/u.exec(window.location.pathname) ?? [];

  return {
    ...home,
    ...Option.getOrNull(readEntry(window.history.state)),
    id: id === undefined ? null : ItemId.make(id),
  };
};

let current: Route | null = null;

const listeners = new Set<() => void>();

const refresh = (): void => {
  current = null;

  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void): (() => void) => {
  if (listeners.size === 0) {
    window.addEventListener("popstate", refresh);
  }

  listeners.add(listener);

  return () => {
    listeners.delete(listener);

    if (listeners.size === 0) {
      window.removeEventListener("popstate", refresh);
    }
  };
};

const snapshot = (): Route => {
  current ??= read();

  return current;
};

export const useRoute = (): Route =>
  useSyncExternalStore(subscribe, snapshot, () => home);

export const useRouteBelowViewer = (): Route => {
  const route = useRoute();
  const [below, setBelow] = useState(route);

  if (route.screen !== "view" && route !== below) {
    setBelow(route);

    return route;
  }

  return below;
};

export const go = (
  change: Partial<Route>,
  mode: "push" | "replace" = "push"
): void => {
  const { id, ...entry } = { ...home, ...change };
  const path = id === null ? "/" : itemPath(id);

  if (mode === "push") {
    window.history.pushState(entry, "", path);
  } else {
    window.history.replaceState(
      window.history.state === null ? null : entry,
      "",
      path
    );
  }

  refresh();
};

export const listScreen = (screen: Route["screen"]): "list" | "search" =>
  screen === "list" ? "list" : "search";

export const viewEntry = (entry: Entry): void => {
  go({
    id: entry.item.id,
    page: entry.match?.page ?? null,
    screen: "view",
    target: targetOf(entry),
  });
};

export const forgetSearchScreens = (): void => {
  const { id, screen } = read();

  if (id === null && screen !== "list") {
    window.history.replaceState(null, "", "/");
  }
};

export const goBack = (): void => {
  if (window.history.state === null) {
    go(home, "replace");
  } else {
    window.history.back();
  }
};

export const leaveItemAndSearch = (): void => {
  window.history.go(-2);
};

export const leaveClosedItem = (open: ItemId | null): void => {
  const { id, screen } = snapshot();

  if (open === null && id !== null && screen !== "view") {
    goBack();
  }
};
