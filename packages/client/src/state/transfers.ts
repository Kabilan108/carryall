import type { Item, UploadId, UploadTarget } from "@carryall/contracts/domain";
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
  readonly target: UploadTarget;
  readonly uploadId: UploadId | null;
}

export interface NameClash {
  readonly asVersion: boolean;
  readonly file: LocalFile;
  readonly item: Item;
}

const [NewItem, ExistingItem] = Target.members;

export const atOnce = 3;

export const createTransfers = (
  runtime: Atom.AtomRuntime<Carryall | HttpClient.HttpClient>,
  platform: Platform,
  items: Items,
  notices: Notices
) => {
  const slots = Semaphore.makeUnsafe(atOnce);
  const running = new Map<number, Fiber.Fiber<void>>();
  let lastKey = 0;

  const transfers = Atom.make<readonly Transfer[]>([]).pipe(Atom.keepAlive);
  const clashes = Atom.make<readonly NameClash[]>([]).pipe(Atom.keepAlive);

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
      target,
      uploadId: null,
    };
  };

  const send = Effect.fnUntraced(function* send(
    transfer: Transfer,
    registry: AtomRegistry.AtomRegistry
  ) {
    const clock = yield* Clock.Clock;
    const { file, key } = transfer;

    const patch = (change: (current: Transfer) => Partial<Transfer>) => {
      registry.update(transfers, (all) =>
        all.map((each) =>
          each.key === key ? { ...each, ...change(each) } : each
        )
      );
    };

    const item = yield* upload({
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
        patch(() => ({ problem: failureText(error), samples: [] }));

        return Effect.succeed(null);
      })
    );

    if (item !== null) {
      yield* items.put(item);
      registry.update(transfers, (all) =>
        all.filter((each) => each.key !== key)
      );
      yield* notices.announce(`${file.fileName} added`);
      yield* items.sync;
    }
  });

  const sendAll = Effect.fnUntraced(function* sendAll(
    added: readonly Transfer[],
    registry: AtomRegistry.AtomRegistry
  ) {
    registry.update(transfers, (all) => [
      ...all.filter(({ key }) => !added.some((each) => each.key === key)),
      ...added,
    ]);

    yield* Effect.forEach(
      added,
      Effect.fnUntraced(function* start(transfer) {
        const fiber = yield* send(transfer, registry).pipe(
          Semaphore.withPermit(slots),
          Effect.forkChild
        );

        running.set(transfer.key, fiber);
        yield* Fibers.await(fiber);
        running.delete(transfer.key);
      }),
      { concurrency: "unbounded", discard: true }
    );
  });

  const addFiles = runtime
    .fn<readonly LocalFile[]>()(
      (files, get) => {
        const known = get.registry.get(items.listing).items;
        const separate: Transfer[] = [];
        const matching: NameClash[] = [];

        for (const file of files) {
          const item = sameName(known, file.fileName);

          if (item === null) {
            separate.push(queued(file, "file", NewItem.make({})));
          } else {
            matching.push({ asVersion: false, file, item });
          }
        }

        get.registry.update(clashes, (waiting) => [...waiting, ...matching]);

        return sendAll(separate, get.registry);
      },
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const settleClashes = runtime
    .fn<readonly NameClash[]>()(
      (settled, get) => {
        get.registry.set(clashes, []);

        return sendAll(
          settled.map(({ asVersion, file, item }) =>
            queued(
              file,
              "file",
              asVersion ? ExistingItem.make({ id: item.id }) : NewItem.make({})
            )
          ),
          get.registry
        );
      },
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const addLink = Effect.fnUntraced(function* addLink(url: string) {
    const api = yield* Carryall;

    yield* items.put(
      yield* api.items.addLink({
        payload: { addedBy: "you", kept: false, url },
      })
    );

    yield* notices.announce("Link added");
    yield* items.sync;
  }, Effect.catch(notices.complainAbout));

  const addPasted = runtime
    .fn<string>()(
      (text, get) => {
        const pasted = readPasted(text);

        return pasted === null
          ? Effect.void
          : Pasted.$match(pasted, {
              Link: ({ url }) => addLink(url),
              Text: ({ fileName, text: contents }) =>
                sendAll(
                  [
                    queued(
                      platform.textFile(fileName, contents),
                      "text",
                      NewItem.make({})
                    ),
                  ],
                  get.registry
                ),
            });
      },
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const retryTransfer = runtime
    .fn<Transfer>()(
      (transfer, get) =>
        sendAll([{ ...transfer, problem: null }], get.registry),
      { concurrent: true }
    )
    .pipe(Atom.keepAlive);

  const cancelTransfer = runtime
    .fn<Transfer>()(
      Effect.fnUntraced(function* cancelTransfer({ key, uploadId }) {
        const fiber = running.get(key);

        yield* Atom.update(transfers, (all) =>
          all.filter((each) => each.key !== key)
        );

        if (fiber !== undefined) {
          yield* Fibers.interrupt(fiber);
        }

        if (uploadId !== null) {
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
  };
};
