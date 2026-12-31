import { sheetAround, sheetText } from "@carryall/client/view/sheets";
import type { Match, Version } from "@carryall/contracts/domain";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { useApp } from "./hooks.ts";
import { TypeIcon } from "./type-icon.tsx";

export const Sheet = ({
  children,
}: {
  readonly children: ReactNode;
}): ReactNode => (
  <span aria-hidden className="@container-size block size-full">
    <span className="mx-[13.75cqw] mt-[min(8.75cqw,12cqh)] block h-full overflow-hidden rounded-t-[1.25cqw] bg-white px-[6.875cqw] pt-[6.25cqw] text-left text-[6.125cqw]/[7.5cqw] wrap-anywhere whitespace-pre-wrap text-[#15191c]">
      {children}
    </span>
  </span>
);

const FirstLines = ({ version }: { readonly version: Version }): ReactNode => {
  const start = useAtomValue(useApp().firstLines(version));

  const text = AsyncResult.match(start, {
    onFailure: () => null,
    onInitial: () => "",
    onSuccess: ({ value }) => sheetText(value),
  });

  return text === null ? <TypeIcon type="text" /> : <Sheet>{text}</Sheet>;
};

export const TextSheet = ({
  className,
  match,
  version,
}: {
  readonly className: string;
  readonly match: Match | null;
  readonly version: Version;
}): ReactNode => {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const around = match?.source === "text" ? sheetAround(match) : null;

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        setSeen(true);
        observer.disconnect();
      }
    });

    if (ref.current) {
      observer.observe(ref.current);
    }

    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <span
      className={`bg-well block shrink-0 overflow-hidden rounded-md ${className}`}
      ref={ref}
    >
      {around && (
        <Sheet>
          {around.before}
          <mark className="bg-mark text-on-amber rounded-[3px]">
            {around.hit}
          </mark>
          {around.after}
        </Sheet>
      )}
      {!around &&
        (seen ? <FirstLines version={version} /> : <Sheet>{null}</Sheet>)}
    </span>
  );
};
