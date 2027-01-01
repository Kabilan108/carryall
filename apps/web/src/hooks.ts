import type { App } from "@carryall/client/state/app";
import type { Size } from "@carryall/client/view/crop";
import { Effect, Option } from "effect";
import type { RefObject } from "react";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

export const AppContext = createContext<App | null>(null);

export const useApp = (): App => {
  const app = useContext(AppContext);

  if (app === null) {
    throw new Error("AppContext is missing");
  }

  return app;
};

export type Layout = "narrow" | "phone" | "tablet" | "wide";

const queries: readonly (readonly [Layout, string])[] = [
  ["phone", "(width < 700px)"],
  ["narrow", "(width < 1000px)"],
  ["tablet", "(width < 1280px)"],
];

const readLayout = (): Layout =>
  queries.find(([, query]) => window.matchMedia(query).matches)?.[0] ?? "wide";

const watchWindow = (listener: () => void): (() => void) => {
  window.addEventListener("resize", listener);

  return () => {
    window.removeEventListener("resize", listener);
  };
};

export const useLayout = (): Layout =>
  useSyncExternalStore(watchWindow, readLayout, () => "wide");

export type ListStyle = "gallery" | "list";

const listStyleKey = "carryall:list-style";

const readListStyle = Option.liftThrowable(() =>
  window.localStorage.getItem(listStyleKey)
);

const saveListStyle = Option.liftThrowable((style: ListStyle) => {
  window.localStorage.setItem(listStyleKey, style);
});

export const useListStyle = (): readonly [
  ListStyle,
  (style: ListStyle) => void,
] => {
  const [style, setStyle] = useState<ListStyle>(() =>
    Option.contains(readListStyle(), "list") ? "list" : "gallery"
  );

  return [
    style,
    (next) => {
      setStyle(next);
      saveListStyle(next);
    },
  ];
};

export const useAfter = (
  millis: number,
  waiting: boolean,
  run: () => void,
  restart?: number
): void => {
  const finish = useEffectEvent(run);

  useEffect(
    () =>
      Effect.runCallback(
        waiting
          ? Effect.sleep(millis).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  finish();
                })
              )
            )
          : Effect.void
      ),
    [millis, restart, waiting]
  );
};

export const useEscape = (active: boolean, run: () => void): void => {
  const press = useEffectEvent(({ key }: KeyboardEvent) => {
    if (
      active &&
      key === "Escape" &&
      document.querySelector("dialog[open]") === null
    ) {
      run();
    }
  });

  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      press(event);
    };

    document.addEventListener("keydown", listen);

    return () => {
      document.removeEventListener("keydown", listen);
    };
  }, []);
};

export const useSize = (): readonly [
  RefObject<HTMLSpanElement | null>,
  Size | null,
] => {
  const ref = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<Size | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        const { height, width } = entry.contentRect;
        setSize({ height, width });
      }
    });

    if (ref.current) {
      observer.observe(ref.current);
    }

    return () => {
      observer.disconnect();
    };
  }, []);

  return [ref, size];
};
