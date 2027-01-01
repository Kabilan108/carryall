import { Sha256 } from "@carryall/contracts/domain";
import { ConfigProvider, Context, Effect, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Blobs } from "../../src/blobs.ts";
import { Database } from "../../src/database.ts";
import { Processing } from "../../src/processing/processing.ts";
import { Search } from "../../src/processing/search.ts";
import { queueSteps } from "../../src/processing/steps.ts";
import { Settings } from "../../src/settings.ts";
import { eventually } from "../harness.ts";
import { run } from "./fixtures.ts";

export interface StepRow {
  readonly name: string;
  readonly state: string;
  readonly attempts: number;
}

export const start = Effect.fnUntraced(function* start(data: string) {
  const fs = yield* FileSystem.FileSystem;

  const settings = Settings.layer.pipe(
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: { CARRYALL_DATA: data, CARRYALL_SELF: "sietch" },
        })
      )
    )
  );

  const services = yield* Layer.build(
    Layer.mergeAll(Processing.layer, Search.layer).pipe(
      Layer.provideMerge(Blobs.layer),
      Layer.provideMerge(Database),
      Layer.provide(settings)
    )
  );

  const sql = Context.get(services, SqlClient.SqlClient);
  const blobs = Context.get(services, Blobs);
  const processing = Context.get(services, Processing);
  const { find, foundText } = Context.get(services, Search);
  let added = 0;

  const add = Effect.fnUntraced(function* add(
    contents: Uint8Array | string,
    fileName = "file",
    itemId?: string
  ) {
    const sha256 = Sha256.make(
      new Bun.CryptoHasher("sha256").update(contents).digest("hex")
    );

    const file = blobs.blobPath(sha256);
    yield* fs.makeDirectory(file.slice(0, -64), { recursive: true });

    yield* fs.writeFile(
      file,
      contents instanceof Uint8Array
        ? contents
        : new TextEncoder().encode(contents)
    );

    added += 1;
    const id = itemId ?? `item-${added}`;

    yield* sql`INSERT OR IGNORE INTO items ${sql.insert({
      createdAt: added,
      id,
      kept: 0,
      kind: "file",
      nextNumber: 1,
      updatedAt: added,
    })}`;

    yield* sql`INSERT INTO versions ${sql.insert({
      addedBy: "you",
      createdAt: added,
      device: "sietch",
      fileName,
      itemId: id,
      mediaType: "application/octet-stream",
      number: added,
      sha256,
      size: contents.length,
    })}`;

    yield* queueSteps(sql, sql`sha256 = ${sha256}`);
    yield* processing.wake;

    return sha256;
  });

  const stepsOf = (sha256: string) =>
    sql<StepRow>`SELECT name, state, attempts FROM steps
      WHERE sha256 = ${sha256} ORDER BY rowid`;

  const settled = Effect.fnUntraced(function* settled(sha256: string) {
    const rows = yield* eventually(
      stepsOf(sha256),
      (found) =>
        found.length === 4 &&
        found.every(({ state }) => state !== "started" && state !== "waiting")
    );

    return Object.fromEntries(rows.map(({ name, state }) => [name, state]));
  });

  const folderOf = (sha256: string) => `${data}/derived/${sha256}`;

  return {
    add,
    blobs,
    find,
    foundText,
    folderOf,
    processing,
    settled,
    sql,
    stepsOf,
  };
});

export const sizeOf = (file: string) =>
  run("vipsheader", [file]).pipe(
    Effect.map((header) => {
      const { height, loader, width } =
        /: (?<width>\d+)x(?<height>\d+) .* (?<loader>\w+)\n$/u.exec(header)
          ?.groups ?? {};

      return { height: Number(height), loader, width: Number(width) };
    })
  );
