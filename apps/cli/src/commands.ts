import { Carryall } from "@carryall/client/api";
import { newestVersion } from "@carryall/client/view/files";
import { foundFiles, whereLabel } from "@carryall/client/view/search";
import { sizeLabel } from "@carryall/client/view/sizes";
import { Alias } from "@carryall/contracts/domain";
import { DateTime, Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { get } from "./get.ts";
import { allItems, locateOne } from "./locate.ts";
import type { Description } from "./output.ts";
import { describe, Json, nameAndSize, print, printable } from "./output.ts";
import { put } from "./put.ts";
import { carryallLayer, serverUrl } from "./server.ts";

const reference = Argument.String("item").pipe(
  Argument.withDescription("An ID, an alias or a Carryall link")
);

const versionNumber = (description: string) =>
  Flag.Int("version").pipe(Flag.withDescription(description), Flag.optional);

const putCommand = Command.make(
  "put",
  {
    as: Flag.String("as").pipe(
      Flag.withDescription("Add a version to the item with this alias"),
      Flag.withSchema(Alias),
      Flag.optional
    ),
    keep: Flag.Boolean("keep").pipe(
      Flag.withDescription("Never delete it automatically"),
      Flag.withDefault(false)
    ),
    name: Flag.String("name").pipe(
      Flag.withDescription("File name to use"),
      Flag.withSchema(Schema.NonEmptyString),
      Flag.optional
    ),
    source: Argument.String("source").pipe(
      Argument.withDescription("A file, a folder, a web link, or - for stdin"),
      Argument.withSchema(Schema.NonEmptyString)
    ),
  },
  put
).pipe(Command.withDescription("Add a file, folder, link or text"));

const getCommand = Command.make(
  "get",
  {
    force: Flag.Boolean("force").pipe(
      Flag.withDescription("Replace an existing file"),
      Flag.withDefault(false)
    ),
    reference,
    to: Flag.String("to").pipe(
      Flag.withDescription("File or folder to write to"),
      Flag.optional
    ),
    version: versionNumber("Download this version"),
  },
  get
).pipe(Command.withDescription("Download a file"));

const lineFor = (described: Description): string =>
  `${nameAndSize(described)}  ${described.link}`;

const findCommand = Command.make(
  "find",
  {
    words: Argument.String("words").pipe(
      Argument.withDescription("Words to look for"),
      Argument.atLeast(1)
    ),
  },
  Effect.fn("find")(function* find({ words }) {
    const { system } = yield* Carryall;

    const [items, hits] = yield* Effect.all(
      [allItems, system.search({ query: { q: words.join(" ") } })],
      { concurrency: 2 }
    );

    const found = yield* Effect.forEach(foundFiles(items, hits), (file) =>
      describe(file.item, file.version).pipe(
        Effect.map((described) => ({
          described,
          match: file.match,
          matches:
            hits.find(({ itemId }) => itemId === file.item.id)?.matches ?? [],
        }))
      )
    );

    yield* print(
      found.map(({ described, matches }) => ({
        ...described,
        matches: matches.map(({ after, before, hit, page, source }) => ({
          page,
          source,
          text: `${before}${hit}${after}`,
        })),
      })),
      found.length === 0
        ? "Nothing found."
        : found
            .flatMap(({ described, match }) => [
              lineFor(described),
              ...(match === null
                ? []
                : [
                    `  ${whereLabel(match)}: ${printable(`${match.before}${match.hit}${match.after}`)}`,
                  ]),
            ])
            .join("\n")
    );
  })
).pipe(Command.withDescription("Search names and contents"));

const listCommand = Command.make(
  "ls",
  {
    from: Flag.String("from").pipe(
      Flag.withDescription("Only files from this device"),
      Flag.optional
    ),
    kept: Flag.Boolean("kept").pipe(
      Flag.withDescription("Only kept items"),
      Flag.withDefault(false)
    ),
  },
  Effect.fn("ls")(function* ls({ from, kept }) {
    const described = yield* allItems.pipe(
      Effect.flatMap(
        Effect.forEach((item) => describe(item, newestVersion(item)))
      )
    );

    const shown = described.filter(
      (one) =>
        (!kept || one.kept) &&
        Option.match(from, {
          onNone: () => true,
          onSome: (device) => one.from.toLowerCase() === device.toLowerCase(),
        })
    );

    yield* print(
      shown,
      shown.length === 0 ? "Nothing here." : shown.map(lineFor).join("\n")
    );
  })
).pipe(Command.withDescription("List items, newest first"));

const setKept = Effect.fn("setKept")(function* setKept(
  given: string,
  kept: boolean
) {
  const { items } = yield* Carryall;
  const { item } = yield* locateOne(given, Option.none());

  const updated = yield* items.update({
    params: { id: item.id },
    payload: { kept },
  });

  const described = yield* describe(updated, newestVersion(updated));
  const name = printable(described.name);

  yield* print(
    described,
    described.expiresAt === null
      ? `Kept ${name}`
      : `${name} will be deleted on ${DateTime.formatIsoDate(DateTime.makeUnsafe(described.expiresAt))}`
  );
});

const keepCommand = Command.make("keep", { reference }, (options) =>
  setKept(options.reference, true)
).pipe(Command.withDescription("Never delete an item automatically"));

const unkeepCommand = Command.make("unkeep", { reference }, (options) =>
  setKept(options.reference, false)
).pipe(Command.withDescription("Let an item be deleted after 14 days"));

const removeCommand = Command.make(
  "rm",
  { reference, version: versionNumber("Delete only this version") },
  Effect.fn("rm")(function* rm(options) {
    const { items } = yield* Carryall;

    const { exact, item, version } = yield* locateOne(
      options.reference,
      options.version
    );

    const onlyVersion = exact || Option.isSome(options.version);
    const name = printable(version.fileName);

    yield* onlyVersion
      ? items.removeVersion({ params: { id: item.id, number: version.number } })
      : items.remove({ params: { id: item.id } });

    yield* print(
      { id: item.id, version: onlyVersion ? version.number : null },
      onlyVersion && item.versions.length > 1
        ? `Deleted version ${version.number} of ${name}`
        : `Deleted ${name}`
    );
  })
).pipe(Command.withDescription("Delete an item or one version"));

const statusCommand = Command.make(
  "status",
  {},
  Effect.fn("status")(function* status() {
    const { system } = yield* Carryall;

    const { acceptingUploads, device, freeBytes, version } =
      yield* system.status({});

    const url = yield* serverUrl;

    yield* print(
      { acceptingUploads, device, freeBytes, url, version },
      [
        `${url}  version ${version}`,
        `This device is ${printable(device)}`,
        acceptingUploads
          ? `${sizeLabel(freeBytes)} free`
          : `${sizeLabel(freeBytes)} free, too little to accept uploads`,
      ].join("\n")
    );
  })
).pipe(Command.withDescription("Show whether the service is reachable"));

export const carry = Command.make("carry").pipe(
  Command.withDescription("Move files between your machines"),
  Command.withSubcommands([
    putCommand,
    getCommand,
    findCommand,
    listCommand,
    keepCommand,
    unkeepCommand,
    removeCommand,
    statusCommand,
  ]),
  Command.provide(carryallLayer),
  Command.withGlobalFlags([Json])
);
