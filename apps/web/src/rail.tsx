import { plural } from "@carryall/client/view/days";
import type { RailDay } from "@carryall/client/view/listing";
import { edgeScroll } from "@carryall/client/view/rail";
import { useAtom, useAtomValue } from "@effect/atom-react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useApp } from "./hooks.ts";

const headingSlack = 60;

const daySections = (scroller: HTMLElement | null): readonly HTMLElement[] => [
  ...(scroller?.querySelectorAll<HTMLElement>("[data-day]") ?? []),
];

const useDayInView = (
  scroller: RefObject<HTMLElement | null>,
  days: readonly RailDay[]
): number | null => {
  const [day, setDay] = useState<number | null>(null);

  useEffect(() => {
    const element = scroller.current;

    const look = () => {
      const [first, ...rest] = daySections(element);
      const top = (element?.scrollTop ?? 0) + headingSlack;

      const last =
        rest.findLast(({ offsetTop }) => offsetTop <= top) ?? first ?? null;

      setDay(last === null ? null : Number(last.dataset.day));
    };

    look();
    element?.addEventListener("scroll", look, { passive: true });

    return () => {
      element?.removeEventListener("scroll", look);
    };
  }, [days, scroller]);

  return day;
};

interface Drag {
  readonly day: RailDay;
  readonly from: number;
  readonly x: number;
  readonly y: number;
}

const Place = ({
  kept,
  label,
  onOpen,
  open,
}: {
  readonly kept: boolean;
  readonly label: string;
  readonly onOpen: (kept: boolean) => void;
  readonly open: boolean;
}): ReactNode => (
  <button
    aria-pressed={open}
    className="hover:bg-raise aria-pressed:bg-ink aria-pressed:text-page flex h-9 w-full items-center rounded-[7px] px-3 font-medium max-[1280px]:px-2 pointer-coarse:h-11"
    onClick={() => {
      onOpen(kept);
    }}
    type="button"
  >
    {label}
  </button>
);

export const Rail = ({
  dots,
  onOpenPlace,
  scroller,
}: {
  readonly dots: number;
  readonly onOpenPlace: () => void;
  readonly scroller: RefObject<HTMLElement | null>;
}): ReactNode => {
  const app = useApp();
  const { rail, waiting } = useAtomValue(app.onScreen);
  const [kept, openPlace] = useAtom(app.openPlace);
  const current = useDayInView(scroller, rail);
  const strip = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const used = rail.filter(({ count }) => count > 0);

  const reachable = used.some(({ day }) => day === current)
    ? current
    : (used[0]?.day ?? null);

  const jump = (day: number, behavior: "auto" | "instant") => {
    const section = daySections(scroller.current).find(
      ({ dataset }) => dataset.day === String(day)
    );

    if (section) {
      scroller.current?.scrollTo({
        behavior,
        top: day === used[0]?.day ? 0 : section.offsetTop,
      });
    }
  };

  const buttons = () => [
    ...(strip.current?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ];

  const nearest = (pointer: number): RailDay | null => {
    const { bottom = 0, top: first = 0 } =
      strip.current?.getBoundingClientRect() ?? {};

    const y = Math.min(Math.max(pointer, first), bottom);
    let best: RailDay | null = null;
    let distance = Number.POSITIVE_INFINITY;

    for (const [index, button] of buttons().entries()) {
      const { height, top } = button.getBoundingClientRect();
      const away = Math.abs(top + height / 2 - y);

      if (away < distance) {
        distance = away;
        best = used[index] ?? null;
      }
    }

    return best;
  };

  const follow = (
    x: number,
    y: number,
    from: number,
    behavior: "auto" | "instant"
  ) => {
    const day = nearest(y);

    if (day) {
      setDrag({ day, from, x, y });
      jump(day.day, behavior);
    }
  };

  const scrollAtEdge = useEffectEvent(() => {
    const element = strip.current;

    if (element && drag && Math.abs(drag.y - drag.from) > 4) {
      const { height, top } = element.getBoundingClientRect();
      const before = element.scrollTop;
      element.scrollTop += edgeScroll(drag.y - top, height);

      if (element.scrollTop !== before) {
        follow(drag.x, drag.y, drag.from, "instant");
      }
    }
  });

  const dragging = drag !== null;

  useEffect(() => {
    let frame = 0;

    const loop = () => {
      scrollAtEdge();
      frame = requestAnimationFrame(loop);
    };

    if (dragging) {
      loop();
    }

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [dragging]);

  const stop = () => {
    setDrag(null);
  };

  const step = (event: KeyboardEvent) => {
    const all = buttons();
    const at = all.findIndex((button) => button.matches(":focus"));

    const targets = new Map([
      ["ArrowDown", at + 1],
      ["ArrowUp", at - 1],
      ["End", all.length - 1],
      ["Home", 0],
    ]);

    const target = targets.get(event.key);

    if (target !== undefined) {
      event.preventDefault();
      const day = used[target];
      all[target]?.focus();

      if (day) {
        jump(day.day, "auto");
      }
    }
  };

  return (
    <nav
      aria-label="Days"
      className="border-line flex min-h-0 flex-col border-r py-5 pr-3 pl-4 select-none max-[1280px]:px-2"
    >
      <div className="border-line mb-2.5 border-b pb-2.5">
        {[false, true].map((each) => (
          <Place
            kept={each}
            key={String(each)}
            label={each ? "Kept" : "Recent"}
            onOpen={(open) => {
              openPlace(open);
              onOpenPlace();
            }}
            open={kept === each}
          />
        ))}
      </div>
      <div
        className="scroll-hidden flex min-h-0 touch-none flex-col overflow-y-auto"
        inert={waiting}
        onKeyDown={step}
        onPointerCancel={stop}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          follow(event.clientX, event.clientY, event.clientY, "auto");
        }}
        onPointerMove={(event) => {
          if (drag) {
            follow(event.clientX, event.clientY, drag.from, "instant");
          }
        }}
        onPointerUp={stop}
        ref={strip}
        role="presentation"
      >
        {rail.map(({ count, day, label, name, shortName }) =>
          count === 0 ? (
            <span
              className="text-faint flex max-h-10 min-h-6 flex-1 basis-10 items-center px-3 max-[1280px]:px-2"
              key={day}
            >
              {shortName}
            </span>
          ) : (
            <button
              aria-current={day === current ? "date" : undefined}
              aria-label={label}
              className="group hover:bg-raise aria-[current]:bg-raise flex max-h-10 min-h-6 flex-1 basis-10 items-center justify-between rounded-[7px] pr-2.5 pl-3 text-left focus-visible:-outline-offset-2 aria-[current]:font-semibold max-[1280px]:px-2"
              key={day}
              onClick={({ detail }) => {
                if (detail === 0) {
                  jump(day, "auto");
                }
              }}
              tabIndex={day === reachable ? 0 : -1}
              title={name}
              type="button"
            >
              {shortName}
              <span aria-hidden className="flex gap-[3px]">
                {Array.from({ length: Math.min(count, dots) }, (_, dot) => (
                  <span
                    className="group-aria-[current]:bg-amber size-[5px] rounded-full bg-[#767b82]"
                    key={dot}
                  />
                ))}
              </span>
            </button>
          )
        )}
      </div>
      <p className="text-dim text-note px-3 pt-4 max-[1280px]:px-2">
        {kept
          ? "Kept files stay until you delete them."
          : "Files are deleted after 14 days unless you keep them."}
      </p>
      {drag && (
        <div
          aria-hidden
          className="bg-ink text-page pointer-events-none fixed z-10 -translate-y-1/2 rounded-lg px-4 py-2.5 font-semibold whitespace-nowrap"
          style={{ left: drag.x + 24, top: drag.y }}
        >
          {drag.day.name}
          <span className="ml-2 font-normal">
            {plural(drag.day.count, "file")}
          </span>
        </div>
      )}
    </nav>
  );
};
