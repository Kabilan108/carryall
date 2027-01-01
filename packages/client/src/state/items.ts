import type { Item, ItemId } from "@carryall/contracts/domain";
import { Clock, Effect, Schedule, Semaphore } from "effect";
import type { HttpClient } from "effect/http";
import { Atom } from "effect/reactivity";

import { Carryall } from "../api.ts";
import type { Failure } from "../view/failures.ts";
import { failureText } from "../view/failures.ts";
import { nameOf, newestVersion } from "../view/files.ts";
import type { Notices } from "./notices.ts";

export interface Listing {
  readonly items: readonly Item[];
  readonly problem: string | null;
  readonly revision: number | null;
}

export interface Removal {
  readonly item: Item;
  readonly version: number | null;
}

const pollEvery = "2 seconds";

const patience = "10 seconds";

const clockStep = 10_000;

export const createItems = (
  runtime: Atom.AtomRuntime<Carryall | HttpClient.HttpClient>,
  notices: Notices,
  startsActive: boolean
) => {
  const oneAtATime = Semaphore.makeUnsafe(1);

  const listing = Atom.make<Listing>({
    items: [],
    problem: null,
    revision: null,
  }).pipe(Atom.keepAlive);

  const active = Atom.make(startsActive).pipe(Atom.keepAlive);
  const now = Atom.make(0).pipe(Atom.keepAlive);

  const fetchChanges = Effect.gen(function* fetchChanges() {
    const { items } = yield* Carryall;
    const { revision } = yield* Atom.get(listing);

    const changes = yield* items
      .list({ query: revision === null ? {} : { since: revision } })
      .pipe(Effect.timeout(patience));

    yield* Atom.update(listing, (known) =>
      changes.items === null && known.problem === null
        ? known
        : {
            items: changes.items ?? known.items,
            problem: null,
            revision: changes.revision,
          }
    );
  });

  const noteProblem = (failure: Failure) =>
    Atom.update(listing, (known) => ({
      ...known,
      problem: failureText(failure),
    }));

  const sync = fetchChanges.pipe(
    Effect.catch(noteProblem),
    Semaphore.withPermit(oneAtATime)
  );

  const tick = Effect.gen(function* tick() {
    const millis = yield* Clock.currentTimeMillis;
    yield* Atom.set(now, Math.floor(millis / clockStep) * clockStep);
    yield* sync;
  });

  const polling = runtime.atom((get) =>
    get(active)
      ? tick.pipe(Effect.repeat(Schedule.spaced(pollEvery)), Effect.asVoid)
      : Effect.void
  );

  const change = <A, E extends Failure, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Semaphore.withPermit(oneAtATime),
      Effect.timeout(patience),
      Effect.andThen(sync),
      Effect.catch(notices.complainAbout)
    );

  const setKept = runtime
    .fn<{ readonly id: ItemId; readonly kept: boolean }>()(
      ({ id, kept }) =>
        change(
          Effect.gen(function* requestKept() {
            const { items } = yield* Carryall;
            yield* items.update({ params: { id }, payload: { kept } });
          })
        ),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const remove = runtime
    .fn<Removal>()(
      ({ item, version }) =>
        change(
          Effect.gen(function* requestRemoval() {
            const { items } = yield* Carryall;
            const { id, versions } = item;
            const number = versions.length === 1 ? versions[0].number : version;

            yield* number === null
              ? items.remove({ params: { id } })
              : items.removeVersion({ params: { id, number } });

            yield* notices.announce(
              number === null || versions.length === 1
                ? `${nameOf(item, newestVersion(item))} deleted`
                : `Version ${number} deleted`
            );
          })
        ),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const retry = runtime.fn(() => tick).pipe(Atom.keepAlive);

  return {
    active,
    listing,
    now,
    polling,
    remove,
    retry,
    setKept,
    sync,
  };
};

export type Items = ReturnType<typeof createItems>;
