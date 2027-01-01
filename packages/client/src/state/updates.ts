import type { Item, Sha256, Version } from "@carryall/contracts/domain";
import { Alias } from "@carryall/contracts/domain";
import { latestPath } from "@carryall/contracts/routes";
import { Effect, Schedule, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";

import type { Carryall } from "../api.ts";
import { newestVersion } from "../view/files.ts";
import type { Items } from "./items.ts";

export const Installed = Schema.Struct({
  packageName: Schema.String,
  versionCode: Schema.Int.check(Schema.isGreaterThan(0)),
});

export type Installed = typeof Installed.Type;

export interface Release {
  readonly version: Version;
  readonly versionCode: number;
}

const releaseAlias = Alias.make("carryall-app");

const releasedPackages: ReadonlySet<string> = new Set([
  "dev.kabilan.carryall",
  "dev.kabilan.carryall.preview",
]);

const releaseName = /^carryall-(?<code>[1-9]\d{0,9})\.apk$/u;

const highestVersionCode = 2_100_000_000;

export const newerRelease = (
  items: readonly Item[],
  { packageName, versionCode: current }: Installed
): Release | null => {
  const item = items.find(({ alias }) => alias === releaseAlias);

  if (item?.kind !== "file" || !releasedPackages.has(packageName)) {
    return null;
  }

  const version = newestVersion(item);
  const code = releaseName.exec(version.fileName)?.groups?.code;
  const versionCode = Number(code);

  return !version.folder &&
    versionCode > current &&
    versionCode <= highestVersionCode
    ? { version, versionCode }
    : null;
};

const isLatest = (origin: string, sha256: Sha256) =>
  HttpClient.head(`${origin}${latestPath(releaseAlias)}`).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.map(({ headers }) => headers.etag === `"${sha256}"`),
    Effect.timeout("20 seconds"),
    Effect.retry({
      schedule: Schedule.spaced("1 minute"),
      while: HttpClient.isTransientError,
    })
  );

export const createUpdates = (
  runtime: Atom.AtomRuntime<Carryall | HttpClient.HttpClient>,
  { active, listing }: Items,
  origin: string
) => {
  const dismissedUpdate = Atom.make<number | null>(null).pipe(Atom.keepAlive);

  const updateFor = Atom.family((installed: Installed) => {
    const release = Atom.make((get) => {
      const { items, problem } = get(listing);

      return get(active) && problem === null
        ? newerRelease(items, installed)
        : null;
    });

    const hash = Atom.make((get) => get(release)?.version.sha256 ?? null);

    const confirmed = runtime.atom((get) => {
      const sha256 = get(hash);

      return sha256 === null ? Effect.succeed(false) : isLatest(origin, sha256);
    });

    return Atom.make((get) => {
      const offered = get(release);
      const answer = get(confirmed);

      return AsyncResult.isSuccess(answer) &&
        !answer.waiting &&
        answer.value &&
        offered?.versionCode !== get(dismissedUpdate)
        ? offered
        : null;
    }).pipe(Atom.keepAlive);
  });

  return { dismissedUpdate, updateFor };
};
