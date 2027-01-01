import { Carryall } from "@carryall/client/api";
import { UploadTarget } from "@carryall/contracts/domain";
import { uploadContentPath, writeHeader } from "@carryall/contracts/routes";
import { BunHttpClient } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import {
  Config,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Schedule,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { get } from "../src/get.ts";
import { Json } from "../src/output.ts";
import { Bench, Described, read, reportedBy, write } from "./support.ts";
import { packed } from "./tar.ts";
import type { Member } from "./tar.ts";

const Saved = Schema.Struct({ ...Described.fields, path: Schema.String });

const [NewItem] = UploadTarget.members;

const permissionsOf = Effect.fnUntraced(function* permissionsOf(name: string) {
  const fs = yield* FileSystem.FileSystem;
  const { file } = yield* Bench;
  const { mode } = yield* fs.stat(file(name));

  return mode % 0o1000;
});

const makeFolder = Effect.fnUntraced(function* makeFolder(
  name: string,
  contents: string
) {
  const fs = yield* FileSystem.FileSystem;
  const { file } = yield* Bench;
  yield* fs.makeDirectory(file(`${name}/deep`), { recursive: true });
  yield* write(`${name}/deep/a b.txt`, contents);
});

const putFolder = Effect.fnUntraced(function* putFolder(
  name: string,
  ...flags: readonly string[]
) {
  const { json } = yield* Bench;
  yield* makeFolder(name, `inside ${name}`);

  return yield* json(Described, ["put", name, ...flags]);
});

const putArchive = Effect.fnUntraced(function* putArchive(
  contents: Uint8Array
) {
  const { url } = yield* Bench;

  return yield* Effect.gen(function* send() {
    const { uploads } = yield* Carryall;

    const { id } = yield* uploads.create({
      payload: {
        addedBy: "you",
        fileName: "crafted.tar.zst",
        folder: true,
        kept: false,
        kind: "file",
        mediaType: "application/zstd",
        size: contents.length,
        target: NewItem.make({}),
      },
    });

    yield* HttpClient.execute(
      HttpClientRequest.patch(`${url}${uploadContentPath(id, 0)}`).pipe(
        HttpClientRequest.setHeader(writeHeader, "1"),
        HttpClientRequest.bodyUint8Array(contents)
      )
    );

    const { item } = yield* uploads.finish({
      params: { id },
      payload: { sha256: null },
    });

    return item;
  }).pipe(
    Effect.provide(Layer.provideMerge(Carryall.layer(url), BunHttpClient.layer))
  );
});

const leftovers = Effect.gen(function* leftovers() {
  const fs = yield* FileSystem.FileSystem;
  const { file } = yield* Bench;
  const names = yield* fs.readDirectory(file("."));

  return names.filter((name) => name.startsWith(".carry-"));
});

const getWith = Effect.fnUntraced(function* getWith(
  reference: string,
  target: string,
  fileSystem: FileSystem.FileSystem
) {
  const { url } = yield* Bench;

  yield* get({
    force: true,
    noExtract: false,
    reference,
    to: Option.some(target),
    version: Option.none(),
  }).pipe(
    Effect.provideService(Json, true),
    Effect.provideService(FileSystem.FileSystem, fileSystem),
    Effect.provide([
      Layer.provideMerge(Carryall.layer(url), BunHttpClient.layer),
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: { CARRYALL_URL: url } })
      ),
    ])
  );
});

interface Crafted {
  readonly title: string;
  readonly members: (victim: string) => readonly Member[];
  readonly code: string | null;
}

const top: Member = { name: "p", type: "folder" };

const evil = (name: string): Member => ({
  contents: "evil",
  name,
  type: "file",
});

const crafted: readonly Crafted[] = [
  {
    code: null,
    members: (victim) => [evil(`${victim}/keep`)],
    title: "an absolute path",
  },
  {
    code: "NotOneFolder",
    members: (victim) => [top, evil(`${victim}/new`)],
    title: "an absolute path next to a folder",
  },
  {
    code: "UnpackingFailed",
    members: () => [top, evil("p/../../victim/keep")],
    title: "a path with ..",
  },
  {
    code: "UnpackingFailed",
    members: (victim) => [
      top,
      { linkTo: victim, name: "p/out", type: "symlink" },
      evil("p/out/new"),
    ],
    title: "a file through an absolute symlink",
  },
  {
    code: "UnpackingFailed",
    members: () => [
      top,
      { linkTo: "../../victim", name: "p/out", type: "symlink" },
      evil("p/out/keep"),
    ],
    title: "a file through a relative symlink",
  },
  {
    code: null,
    members: (victim) => [
      top,
      { linkTo: victim, name: "p/out", type: "symlink" },
      { mode: 0o777, name: "p/out", type: "folder" },
    ],
    title: "a folder over a symlink",
  },
  {
    code: "UnpackingFailed",
    members: (victim) => [
      top,
      { linkTo: `${victim}/keep`, name: "p/hard", type: "hardlink" },
      evil("p/hard"),
    ],
    title: "a hard link to an absolute path",
  },
  {
    code: "UnpackingFailed",
    members: () => [
      top,
      { linkTo: "../victim/keep", name: "p/hard", type: "hardlink" },
      evil("p/hard"),
    ],
    title: "a hard link with ..",
  },
  {
    code: "UnpackingFailed",
    members: (victim) => [
      top,
      { linkTo: victim, name: "p/out", type: "symlink" },
      { linkTo: "p/out/keep", name: "p/hard", type: "hardlink" },
    ],
    title: "a hard link through a symlink",
  },
  {
    code: "NotOneFolder",
    members: (victim) => [{ linkTo: victim, name: "p", type: "symlink" }],
    title: "only a symlink",
  },
  {
    code: "NotOneFolder",
    members: () => [top, { name: "q", type: "folder" }],
    title: "two folders",
  },
  { code: "NotOneFolder", members: () => [evil("p")], title: "only a file" },
  { code: "NotOneFolder", members: () => [], title: "nothing" },
  {
    code: "UnpackingFailed",
    members: () => [
      { mode: 0o555, name: "p", type: "folder" },
      { mode: 0o555, name: "p/locked", type: "folder" },
      evil("p/locked/../../../victim/keep"),
    ],
    title: "read-only folders and a path with ..",
  },
  {
    code: "UnpackingFailed",
    members: (victim) => [
      top,
      { mode: 0o555, name: "p/\u00FF", type: "folder" },
      { mode: 0o555, name: "p/\u00FF/locked", type: "folder" },
      { linkTo: victim, name: "p/\u00EF\u00BF\u00BD", type: "symlink" },
      evil("p/../../victim/keep"),
    ],
    title: "a symlink named like an unreadable folder name",
  },
];

layer(Bench.layer, { excludeTestServices: true })("carry folders", (it) => {
  it.effect("come back as they were", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json, run } = yield* Bench;
      yield* makeFolder("project", "nested");
      yield* write("project/run.sh", "#!/bin/sh");
      yield* fs.chmod(file("project/run.sh"), 0o755);
      yield* fs.symlink("deep/a b.txt", file("project/link"));
      yield* fs.symlink("/nowhere/else", file("project/outward"));
      yield* fs.chmod(file("project/deep"), 0o555);
      yield* fs.chmod(file("project"), 0o555);
      yield* fs.makeDirectory(file("arrived"));

      const put = yield* json(Described, ["put", "project/"]);
      const saved = yield* json(Saved, ["get", put.link, "--to", "arrived"]);
      const text = yield* run(["get", put.id, "--to", "printed"]);

      assert.strictEqual(saved.kind, "folder");
      assert.strictEqual(saved.path, file("arrived/project"));
      assert.match(text.stdout, /^project\.tar\.zst {2}.+\n.+\/printed\n$/u);

      for (const name of ["arrived/project", "printed"]) {
        assert.strictEqual(yield* read(`${name}/deep/a b.txt`), "nested");
        assert.strictEqual(yield* permissionsOf(`${name}/run.sh`), 0o755);
        assert.strictEqual(yield* permissionsOf(`${name}/deep`), 0o555);
        assert.strictEqual(yield* permissionsOf(name), 0o555);

        assert.strictEqual(
          yield* fs.readLink(file(`${name}/link`)),
          "deep/a b.txt"
        );

        assert.strictEqual(
          yield* fs.readLink(file(`${name}/outward`)),
          "/nowhere/else"
        );
      }

      assert.deepStrictEqual(yield* leftovers, []);

      for (const name of ["project", "arrived/project", "printed"]) {
        yield* fs.chmod(file(name), 0o755);
        yield* fs.chmod(file(`${name}/deep`), 0o755);
      }
    })
  );

  it.effect("are told apart from a .tar.zst file", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json, run } = yield* Bench;
      const folder = yield* putFolder("backup");
      yield* run(["get", folder.id, "--no-extract"]);
      const archive = yield* json(Described, ["put", "backup.tar.zst"]);
      yield* fs.makeDirectory(file("own"));
      const saved = yield* json(Saved, ["get", archive.id, "--to", "own"]);
      const unclear = yield* reportedBy(["get", folder.link, "--to", "own"]);

      const stillUnclear = yield* reportedBy([
        "get",
        folder.link,
        "--no-extract",
        "--to",
        "own",
      ]);

      const listed = yield* json(Schema.Array(Described), ["ls"]);
      const found = yield* json(Schema.Array(Described), ["find", "backup"]);

      assert.strictEqual(archive.sha256, folder.sha256);
      assert.strictEqual(archive.kind, "file");
      assert.strictEqual(saved.path, file("own/backup.tar.zst"));
      assert.deepStrictEqual(yield* fs.readDirectory(file("own")), [
        "backup.tar.zst",
      ]);
      assert.strictEqual(unclear.error.code, "Ambiguous");
      assert.strictEqual(stillUnclear.error.code, "Ambiguous");

      for (const items of [listed, found]) {
        assert.strictEqual(
          items.find(({ id }) => id === folder.id)?.kind,
          "folder"
        );

        assert.strictEqual(
          items.find(({ id }) => id === archive.id)?.kind,
          "file"
        );
      }
    })
  );

  it.effect("share an item with file versions", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json, run } = yield* Bench;
      yield* write("mixed.txt", "a file");
      yield* run(["put", "mixed.txt", "--as", "mixed"]);
      const folder = yield* putFolder("mixed", "--update", "mixed");
      yield* run(["get", "mixed", "--no-extract"]);

      const archive = yield* json(Described, [
        "put",
        "mixed.tar.zst",
        "--update",
        "mixed",
      ]);

      yield* fs.makeDirectory(file("versions"));

      for (const version of ["1", "2", "3"]) {
        yield* run(["get", "mixed", "--version", version, "--to", "versions"]);
      }

      const unclear = yield* reportedBy(["get", folder.link, "--to", "x"]);

      assert.strictEqual(folder.version, 2);
      assert.strictEqual(folder.kind, "folder");
      assert.strictEqual(archive.version, 3);
      assert.strictEqual(archive.kind, "file");
      assert.include(unclear.error.message, "versions 3, 2");
      assert.sameMembers(yield* fs.readDirectory(file("versions")), [
        "mixed",
        "mixed.tar.zst",
        "mixed.txt",
      ]);
    })
  );

  it.effect("go where --to says", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json } = yield* Bench;
      const put = yield* putFolder("source");
      yield* fs.makeDirectory(file("existing"));
      yield* fs.remove(file("source"), { recursive: true });

      const places = [
        { args: [], path: "source" },
        { args: ["--to", "existing"], path: "existing/source" },
        { args: ["--to", "renamed"], path: "renamed" },
        { args: ["--to", "slashed/"], path: "slashed" },
      ];

      for (const { args, path } of places) {
        const saved = yield* json(Saved, ["get", put.id, ...args]);
        assert.strictEqual(saved.path, file(path));

        assert.strictEqual(
          yield* read(`${path}/deep/a b.txt`),
          "inside source"
        );
      }
    })
  );

  it.effect("never replace or join what is there", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file } = yield* Bench;
      const put = yield* putFolder("taken");
      yield* write("taken/mine.txt", "mine");
      yield* fs.makeDirectory(file("holder/taken"), { recursive: true });
      yield* write("occupied", "a file");

      const attempts = [
        { args: [], path: "taken" },
        { args: ["--to", "holder"], path: "holder/taken" },
        { args: ["--to", "occupied"], path: "occupied" },
      ];

      for (const { args, path } of attempts) {
        for (const force of [[], ["--force"]]) {
          const { code, error } = yield* reportedBy([
            "get",
            put.id,
            ...args,
            ...force,
          ]);

          assert.strictEqual(code, 1);

          assert.deepStrictEqual(error, {
            code: "AlreadyExists",
            message: `${file(path)} already exists. Move it, or choose another path with --to.`,
          });
        }
      }

      assert.strictEqual(yield* read("taken/mine.txt"), "mine");
      assert.strictEqual(yield* read("occupied"), "a file");
      assert.deepStrictEqual(yield* fs.readDirectory(file("holder/taken")), []);
      assert.deepStrictEqual(yield* leftovers, []);
    })
  );

  it.effect("refuse a folder that appeared just before the last move", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file } = yield* Bench;
      const { id } = yield* putFolder("raced");
      const target = file("appeared");

      const result = yield* getWith(id, target, {
        ...fs,
        chmod: (path, mode) =>
          fs.makeDirectory(target).pipe(Effect.andThen(fs.chmod(path, mode))),
      }).pipe(Effect.flip);

      assert.deepInclude(result, { code: "AlreadyExists" });
      assert.deepStrictEqual(yield* fs.readDirectory(target), []);
      assert.deepStrictEqual(yield* leftovers, []);
    })
  );

  it.effect("leave nothing behind when the last move fails", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file } = yield* Bench;
      const { id } = yield* putFolder("stuck");
      const target = file("unmoved");

      yield* getWith(id, target, {
        ...fs,
        rename: (from) => fs.rename(from, "/proc/nowhere"),
      }).pipe(Effect.flip);

      assert.isFalse(yield* fs.exists(target));
      assert.deepStrictEqual(yield* leftovers, []);
    })
  );

  it.effect("leave nothing behind when the download is damaged", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { data, file } = yield* Bench;
      const { id, sha256 } = yield* putFolder("harmed");
      const blob = `${data}/blobs/${sha256.slice(0, 2)}/${sha256}`;
      const contents = yield* fs.readFile(blob);
      yield* fs.remove(blob);
      yield* fs.writeFile(blob, contents.toReversed());
      const { error } = yield* reportedBy(["get", id, "--to", "whole"]);

      assert.strictEqual(error.code, "Corrupted");
      assert.isFalse(yield* fs.exists(file("whole")));
      assert.deepStrictEqual(yield* leftovers, []);
    })
  );

  it.effect("leave nothing behind when interrupted", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, start } = yield* Bench;
      const PATH = yield* Config.String("PATH");
      const put = yield* putFolder("halted");
      yield* fs.makeDirectory(file("tools"));

      yield* write(
        "tools/tar",
        `#!/bin/sh\nPATH='${PATH}'\ntar "$@"\ntouch '${file("unpacked")}'\nexec sleep 60\n`
      );

      yield* fs.chmod(file("tools/tar"), 0o755);

      const child = yield* start(["get", put.id, "--to", "stopped"], {
        env: { PATH: `${file("tools")}:${PATH}` },
      });

      yield* fs
        .access(file("unpacked"))
        .pipe(
          Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 500 })
        );

      assert.strictEqual((yield* leftovers).length, 2);
      yield* child.kill({ killSignal: "SIGINT" });

      assert.isFalse(yield* fs.exists(file("stopped")));
      assert.deepStrictEqual(yield* leftovers, []);
    })
  );

  it.effect.each(crafted)(
    "write nothing outside for $title",
    ({ code, members, title }) =>
      Effect.gen(function* test() {
        const fs = yield* FileSystem.FileSystem;
        const { file, run } = yield* Bench;
        const victim = file("victim");
        yield* fs.makeDirectory(victim, { recursive: true });
        yield* fs.chmod(victim, 0o755);
        yield* write("victim/keep", "keep");
        const before = yield* fs.readDirectory(file("."));
        const { id } = yield* putArchive(packed(members(victim)));
        const args = ["get", id, "--to", title];

        if (code === null) {
          assert.strictEqual((yield* run(args)).code, 0);
          yield* fs.remove(file(title), { recursive: true });
        } else {
          assert.strictEqual((yield* reportedBy(args)).error.code, code);
        }

        assert.deepStrictEqual(yield* fs.readDirectory(victim), ["keep"]);
        assert.strictEqual(yield* read("victim/keep"), "keep");
        assert.strictEqual(yield* permissionsOf("victim"), 0o755);
        assert.sameMembers(yield* fs.readDirectory(file(".")), before);
      })
  );

  it.effect("ignore tar options that would allow absolute paths", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, run } = yield* Bench;
      const outside = file("outside");

      const { id } = yield* putArchive(packed([evil(`${outside}/new`)]));

      yield* run(["get", id, "--to", "kept-in"], {
        env: { TAR_OPTIONS: "--absolute-names" },
      });

      assert.isTrue(yield* fs.exists(file("kept-in")));
      assert.isFalse(yield* fs.exists(outside));
    })
  );

  it.effect("report an archive that isn't one", () =>
    Effect.gen(function* test() {
      const { id } = yield* putArchive(new TextEncoder().encode("not packed"));
      const { error } = yield* reportedBy(["get", id, "--to", "unreadable"]);

      assert.strictEqual(error.code, "UnpackingFailed");
      assert.deepStrictEqual(yield* leftovers, []);
    })
  );
});
