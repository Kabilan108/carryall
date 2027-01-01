import { useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";

import { useApp } from "./hooks.ts";

export const Toast = (): ReactNode => {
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
