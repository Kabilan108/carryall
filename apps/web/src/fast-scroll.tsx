import { plural } from "@carryall/client/view/days";
import type { RailDay } from "@carryall/client/view/listing";
import { ChevronsUpDown } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";

import { useAfter } from "./hooks.ts";
import { useDayInView } from "./rail.tsx";

const handleHeight = 56;

const lingerMillis = 1200;

const pagesWorthScrolling = 2;

export const FastScroll = ({
  days,
  scroller,
}: {
  readonly days: readonly RailDay[];
  readonly scroller: RefObject<HTMLElement | null>;
}): ReactNode => {
  const current = useDayInView(scroller, days);
  const track = useRef<HTMLDivElement>(null);
  const [fraction, setFraction] = useState(0);
  const [shown, setShown] = useState(false);
  const [grab, setGrab] = useState<number | null>(null);
  const held = grab !== null;
  const day = days.find((each) => each.day === current);

  useEffect(() => {
    const element = scroller.current;

    const look = () => {
      if (!element) {
        return;
      }

      const { clientHeight, scrollHeight, scrollTop } = element;

      if (scrollHeight > clientHeight * pagesWorthScrolling) {
        setFraction(
          Math.min(1, Math.max(0, scrollTop / (scrollHeight - clientHeight)))
        );
        setShown(true);
      }
    };

    element?.addEventListener("scroll", look, { passive: true });

    return () => {
      element?.removeEventListener("scroll", look);
    };
  }, [scroller]);

  useAfter(
    lingerMillis,
    shown && !held,
    () => {
      setShown(false);
    },
    fraction
  );

  const release = () => {
    setGrab(null);
  };

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-y-2 right-0 z-3 w-12"
      ref={track}
    >
      <div
        className={`bg-raise text-ink absolute right-0 grid h-14 w-9 touch-none place-items-center rounded-l-full shadow-lg transition-opacity duration-200 ${shown ? "pointer-events-auto" : "opacity-0"}`}
        onPointerCancel={release}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setGrab(
            event.clientY - event.currentTarget.getBoundingClientRect().top
          );
        }}
        onPointerMove={({ clientY }) => {
          const element = scroller.current;
          const box = track.current?.getBoundingClientRect();

          if (grab !== null && element && box) {
            const at = (clientY - grab - box.top) / (box.height - handleHeight);

            element.scrollTop =
              Math.min(1, Math.max(0, at)) *
              (element.scrollHeight - element.clientHeight);
          }
        }}
        onPointerUp={release}
        style={{ top: `calc(${fraction} * (100% - ${handleHeight}px))` }}
      >
        <ChevronsUpDown className="size-5" />
        {held && day && (
          <span className="bg-ink text-page absolute right-14 rounded-full px-4 py-2.5 font-semibold whitespace-nowrap">
            {day.name}
            <span className="ml-2 font-normal">
              {plural(day.count, "file")}
            </span>
          </span>
        )}
      </div>
    </div>
  );
};
