import { Effect } from "effect";
import type { HttpClient } from "effect/http";
import { Atom } from "effect/reactivity";

import type { Carryall } from "../api.ts";
import type { Failure } from "../view/failures.ts";
import { failureText } from "../view/failures.ts";

export interface Notice {
  readonly text: string;
  readonly tone: "done" | "problem";
}

const visibleFor = { done: "2 seconds", problem: "7 seconds" } as const;

export const createNotices = (
  runtime: Atom.AtomRuntime<Carryall | HttpClient.HttpClient>
) => {
  const notice = Atom.make<Notice | null>(null).pipe(Atom.keepAlive);

  const expiry = runtime.atom((get) => {
    const shown = get(notice);

    return shown === null
      ? Effect.void
      : Effect.sleep(visibleFor[shown.tone]).pipe(
          Effect.andThen(Atom.set(notice, null))
        );
  });

  const announce = (text: string) => Atom.set(notice, { text, tone: "done" });

  const complain = (text: string) =>
    Atom.set(notice, { text, tone: "problem" });

  const complainAbout = (failure: Failure) => complain(failureText(failure));

  return { announce, complain, complainAbout, expiry, notice };
};

export type Notices = ReturnType<typeof createNotices>;
