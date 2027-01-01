import type {
  Item,
  ItemId,
  UploadId,
  UploadTarget,
} from "@carryall/contracts/domain";
import { UploadTarget as Target } from "@carryall/contracts/domain";
import type { Fiber } from "effect";
import { Clock, Effect, Fiber as Fibers, Semaphore } from "effect";
import type { HttpClient } from "effect/http";
import type { AtomRegistry } from "effect/reactivity";
import { Atom } from "effect/reactivity";

import { Carryall } from "../api.ts";
import { upload } from "../uploader.ts";
import { failureText } from "../view/failures.ts";
import { sameName } from "../view/listing.ts";
import { Pasted, readPasted } from "../view/pasted.ts";
import type { Sample } from "../view/transfers.ts";
import { addSample } from "../view/transfers.ts";
import type { Items } from "./items.ts";
import type { Notices } from "./notices.ts";
import type { LocalFile, Platform } from "./platform.ts";

export interface Transfer {
  readonly file: LocalFile;
  readonly key: number;
  readonly kind: "file" | "text";
  readonly problem: string | null;
  readonly samples: readonly Sample[];
  readonly sending: boolean;
  readonly target: UploadTarget;
  readonly uploadId: UploadId | null;
}

export interface NameClash {
  readonly file: LocalFile;
  readonly items: readonly Item[];
  readonly versionOf: ItemId | null;
}

const [NewItem, ExistingItem] = Target.members;

const atOnce = 3;

export const createTransfers = (
  runtime: Atom.AtomRuntime<Carryall | HttpClient.HttpClient>,
  platform: Platform,
  items: Items,
  notices: Notices,
  selection: Atom.Atom<{ readonly id: ItemId | null }>
) => {
  const slots = Semaphore.makeUnsafe(atOnce);
  const running = new Map<number, Fiber.Fiber<void>>();
  let lastKey = 0;

  const transfers = Atom.make<readonly Transfer[]>([]).pipe(Atom.keepAlive);
  const clashes = Atom.make<readonly NameClash[]>([]).pipe(Atom.keepAlive);

  const unfinished = Atom.make(
    (get) => get(transfers).length > 0 || get(clashes).length > 0
  );

  const queued = (
    file: LocalFile,
    kind: Transfer["kind"],
    target: UploadTarget
  ): Transfer => {
    lastKey += 1;

    return {
      file,
      key: lastKey,
      kind,
      problem: null,
      samples: [],
      sending: false,
      target,
      uploadId: null,
    };
  };

  const send = Effect.fnUntraced(function* send(
    key: number,
    registry: AtomRegistry.AtomRegistry
  ) {
    const clock = yield* Clock.Clock;
    const transfer = registry.get(transfers).find((each) => each.key === key);

    if (transfer === undefined) {
      return;
    }

    const { file } = transfer;

    const patch = (change: (current: Transfer) => Partial<Transfer>) => {
      registry.update(transfers, (all) =>
        all.map((each) =>
          each.key === key ? { ...each, ...change(each) } : each
        )
      );
    };

    patch(() => ({ sending: true }));

    const uploaded = yield* upload({
      onProgress: (sent) => {
        const at = clock.currentTimeMillisUnsafe();
        patch(({ samples }) => ({ samples: addSample(samples, { at, sent }) }));
      },
      onStarted: (uploadId) =>
        Effect.sync(() => {
          patch(() => ({ uploadId }));
        }),
      payload: {
        addedBy: "you",
        fileName: file.fileName,
        kept: false,
        kind: transfer.kind,
        mediaType: file.mediaType,
        size: file.size,
        target: transfer.target,
      },
      resume: transfer.uploadId,
      send: file.send,
      sha256: Effect.succeed(null),
    }).pipe(
      Effect.catch((error) => {
        patch(() => ({
          problem: failureText(error),
          samples: [],
          sending: false,
        }));

        return Effect.succeed(null);
      })
    );

    if (uploaded !== null) {
      yield* items.sync;
      registry.update(transfers, (all) =>
        all.filter((each) => each.key !== key)
      );
      yield* notices.announce(`${file.fileName} added`);
    }
  });

  const run = runtime
    .fn<readonly number[]>()(
      (keys, get) =>
        Effect.forEach(
          keys,
          Effect.fnUntraced(function* start(key) {
            const fiber = yield* send(key, get.registry).pipe(
              Semaphore.withPermit(slots),
              Effect.forkChild
            );

            running.set(key, fiber);
            yield* Fibers.await(fiber);
            running.delete(key);
          }),
          { concurrency: "unbounded", discard: true }
        ),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const enqueue = (
    context: Atom.WriteContext<null>,
    added: readonly Transfer[]
  ) => {
    context.set(transfers, [...context.get(transfers), ...added]);
    context.set(
      run,
      added.map(({ key }) => key)
    );
  };

  const addFiles = Atom.writable(
    () => null,
    (context, files: readonly LocalFile[]) => {
      const known = context.get(items.listing).items;
      const picked = context.get(selection).id;
      const separate: Transfer[] = [];
      const matching: NameClash[] = [];

      for (const file of files) {
        const same = sameName(known, file.fileName);
        const pickedOnly = same.filter(({ id }) => id === picked);

        if (same.length === 0) {
          separate.push(queued(file, "file", NewItem.make({})));
        } else {
          matching.push({
            file,
            items: pickedOnly.length === 0 ? same : pickedOnly,
            versionOf: null,
          });
        }
      }

      context.set(clashes, [...context.get(clashes), ...matching]);
      enqueue(context, separate);
    }
  );

  const settleClashes = Atom.writable(
    () => null,
    (context, settled: readonly NameClash[]) => {
      context.set(clashes, []);
      enqueue(
        context,
        settled.map(({ file, versionOf }) =>
          queued(
            file,
            "file",
            versionOf === null
              ? NewItem.make({})
              : ExistingItem.make({ id: versionOf })
          )
        )
      );
    }
  );

  const addLink = runtime
    .fn<string>()(
      Effect.fnUntraced(function* addLink(url) {
        const api = yield* Carryall;

        yield* api.items.addLink({
          payload: { addedBy: "you", kept: false, url },
        });

        yield* items.sync;
        yield* notices.announce("Link added");
      }, Effect.catch(notices.complainAbout)),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const addPasted = Atom.writable(
    () => null,
    (context, text: string) => {
      const pasted = readPasted(text);

      if (pasted === null) {
        return;
      }

      Pasted.$match(pasted, {
        Link: ({ url }) => {
          context.set(addLink, url);
        },
        Text: ({ fileName, text: contents }) => {
          enqueue(context, [
            queued(
              platform.textFile(fileName, contents),
              "text",
              NewItem.make({})
            ),
          ]);
        },
      });
    }
  );

  const retryTransfer = Atom.writable(
    () => null,
    (context, key: number) => {
      context.set(
        transfers,
        context
          .get(transfers)
          .map((each) => (each.key === key ? { ...each, problem: null } : each))
      );
      context.set(run, [key]);
    }
  );

  const cancelTransfer = runtime
    .fn<number>()(
      Effect.fnUntraced(function* cancelTransfer(key) {
        const fiber = running.get(key);

        const uploadId = (yield* Atom.get(transfers)).find(
          (each) => each.key === key
        )?.uploadId;

        yield* Atom.update(transfers, (all) =>
          all.filter((each) => each.key !== key)
        );

        if (fiber !== undefined) {
          yield* Fibers.interrupt(fiber);
        }

        if (uploadId !== undefined && uploadId !== null) {
          const { uploads } = yield* Carryall;

          yield* uploads
            .cancel({ params: { id: uploadId } })
            .pipe(Effect.ignore);
        }
      }),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  return {
    addFiles,
    addPasted,
    cancelTransfer,
    clashes,
    retryTransfer,
    settleClashes,
    transfers,
    unfinished,
  };
};
