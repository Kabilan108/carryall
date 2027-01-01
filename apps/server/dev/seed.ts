import { Alias } from "@carryall/contracts/domain";
import { Clock, ConfigProvider, Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { Blobs } from "../src/blobs.ts";
import { Database } from "../src/database.ts";
import { Items, Target } from "../src/items.ts";
import { Settings } from "../src/settings.ts";
import { Uploads } from "../src/uploads.ts";
import type { Sample } from "./samples.ts";
import { samples } from "./samples.ts";

const dayMillis = 86_400_000;

const put = Effect.fnUntraced(function* put({
  addedBy,
  alias,
  contents,
  device,
  kept,
}: Sample) {
  const uploads = yield* Uploads;

  if ("url" in contents) {
    yield* uploads.addLink({ addedBy, kept, url: contents.url }, device);

    return;
  }

  const { bytes, fileName, folder = false, mediaType } = contents;

  const { id } = yield* uploads.create(
    {
      addedBy,
      fileName,
      folder,
      kept,
      kind: "file",
      mediaType,
      size: bytes.length,
      target:
        alias === null
          ? Target.cases.NewItem.make({})
          : Target.cases.Alias.make({ alias: Alias.make(alias) }),
    },
    device
  );

  yield* uploads.append(
    id,
    0,
    new Request("http://localhost", { body: new Blob([bytes]), method: "POST" })
  );

  yield* uploads.finish(id, null);
});

export const seed = Effect.fnUntraced(function* seed(data: string) {
  const clock = yield* Clock.Clock;
  const now = yield* Clock.currentTimeMillis;

  const services = Uploads.layer.pipe(
    Layer.provideMerge(Items.layer),
    Layer.provideMerge(Blobs.layer),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(Database),
    Layer.provideMerge(Settings.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            CARRYALL_DATA: data,
            CARRYALL_MIN_FREE_BYTES: "0",
            CARRYALL_SELF: "seed",
          },
        })
      )
    )
  );

  const all = yield* samples;

  yield* Effect.forEach(
    all,
    (sample) => {
      const at = now - Math.round(sample.daysAgo * dayMillis);

      return put(sample).pipe(
        Effect.provideService(Clock.Clock, {
          currentTimeMillis: Effect.succeed(at),
          currentTimeMillisUnsafe: () => at,
          currentTimeNanos: clock.currentTimeNanos,
          currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
          monotonicTimeNanos: clock.monotonicTimeNanos,
          monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
          sleep: (duration) => clock.sleep(duration),
        })
      );
    },
    { discard: true }
  ).pipe(Effect.provide(services));

  return all.length;
});
