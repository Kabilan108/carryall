import { ItemId } from "@carryall/contracts/domain";
import { itemPath } from "@carryall/contracts/routes";
import { Option, Schema } from "effect";
import { useSyncExternalStore } from "react";

const Entry = Schema.Struct({
  at: Schema.NullOr(Schema.Int),
  screen: Schema.Literals(["list", "search", "match", "view"]),
});

export interface Route {
  readonly at: number | null;
  readonly id: ItemId | null;
  readonly screen: typeof Entry.Type.screen;
}

const home: Route = { at: null, id: null, screen: "list" };

const readEntry = Schema.decodeUnknownOption(Entry);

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

export const go = (
  change: Partial<Route>,
  mode: "push" | "replace" = "push"
): void => {
  const { at, id, screen } = { ...home, ...change };
  const path = id === null ? "/" : itemPath(id);

  if (mode === "push") {
    window.history.pushState({ at, screen }, "", path);
  } else {
    window.history.replaceState(
      window.history.state === null ? null : { at, screen },
      "",
      path
    );
  }

  refresh();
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
