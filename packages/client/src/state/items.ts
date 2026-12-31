import type { Item, ItemId } from "@carryall/contracts/domain";
import { Clock, Effect, Schedule, Semaphore } from "effect";
import type { HttpClient } from "effect/http";
import { Atom } from "effect/reactivity";

import { Carryall } from "../api.ts";
import type { Failure } from "../view/failures.ts";
import { failureText } from "../view/failures.ts";
import type { Notices } from "./notices.ts";

export interface Listing {
  readonly items: readonly Item[];
  readonly problem: string | null;
  readonly revision: number | null;
}

const pollEvery = "2 seconds";

const clockStep = 10_000;

export const createItems = (
  runtime: Atom.AtomRuntime<Carryall | HttpClient.HttpClient>,
  notices: Notices
) => {
  const oneAtATime = Semaphore.makeUnsafe(1);

  const listing = Atom.make<Listing>({
    items: [],
    problem: null,
    revision: null,
  }).pipe(Atom.keepAlive);

  const active = Atom.make(true).pipe(Atom.keepAlive);
  const now = Atom.make(0).pipe(Atom.keepAlive);

  const fetchChanges = Effect.gen(function* fetchChanges() {
    const { items } = yield* Carryall;
    const { revision } = yield* Atom.get(listing);

    const changes = yield* items
      .list({ query: revision === null ? {} : { since: revision } })
      .pipe(Effect.timeout("10 seconds"));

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

  const put = (item: Item) =>
    Atom.update(listing, (known) => ({
      ...known,
      items: [item, ...known.items.filter(({ id }) => id !== item.id)],
    }));

  const drop = (id: ItemId) =>
    Atom.update(listing, (known) => ({
      ...known,
      items: known.items.filter((item) => item.id !== id),
    }));

  const change = <A, E extends Failure, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Semaphore.withPermit(oneAtATime),
      Effect.andThen(sync),
      Effect.catch(notices.complainAbout)
    );

  const setKept = runtime
    .fn<{ readonly id: ItemId; readonly kept: boolean }>()(
      ({ id, kept }) =>
        change(
          Effect.gen(function* requestKept() {
            const { items } = yield* Carryall;
            yield* put(
              yield* items.update({ params: { id }, payload: { kept } })
            );
          })
        ),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const remove = runtime
    .fn<Item>()(
      ({ id, name }) =>
        change(
          Effect.gen(function* requestRemoval() {
            const { items } = yield* Carryall;
            yield* items.remove({ params: { id } });
            yield* drop(id);
            yield* notices.announce(`${name} deleted`);
          })
        ),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const removeVersion = runtime
    .fn<{ readonly id: ItemId; readonly number: number }>()(
      (params) =>
        change(
          Effect.gen(function* requestVersionRemoval() {
            const { items } = yield* Carryall;
            yield* items.removeVersion({ params });
            yield* notices.announce(`Version ${params.number} deleted`);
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
    put,
    remove,
    removeVersion,
    retry,
    setKept,
    sync,
  };
};

export type Items = ReturnType<typeof createItems>;
