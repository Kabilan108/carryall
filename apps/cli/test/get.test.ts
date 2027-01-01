import { Carryall } from "@carryall/client/api";
import { BunHttpClient } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Schema,
} from "effect";

import { get } from "../src/get.ts";
import { Json } from "../src/output.ts";
import { Bench, Described, read, reportedBy, write } from "./support.ts";

const Saved = Schema.Struct({ ...Described.fields, path: Schema.String });

layer(Bench.layer, { excludeTestServices: true })("carry get", (it) => {
  it.effect("finds a file by ID, alias, link and page address", () =>
    Effect.gen(function* test() {
      const { file, json, run, url } = yield* Bench;
      yield* write("plan.md", "the plan");
      const put = yield* json(Described, ["put", "plan.md", "--as", "plan"]);

      const references = [
        put.id,
        "plan",
        put.link,
        `${url}/plan/latest`,
        `${url}/i/${put.id}`,
        `${url}/i/${put.id}/latest`,
      ];

      for (const [index, reference] of references.entries()) {
        const name = `copy-${index}.md`;
        const result = yield* run(["get", reference, "--to", name]);

        assert.deepStrictEqual(result, {
          code: 0,
          stderr: "",
          stdout: `plan.md  8 B\n${file(name)}\n`,
        });

        assert.strictEqual(yield* read(name), "the plan");
      }
    })
  );

  it.effect("gets the newest version, or the one asked for", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      yield* write("draft.txt", "first");
      const first = yield* json(Described, ["put", "draft.txt", "--as=draft"]);
      yield* write("draft.txt", "second");
      yield* run(["put", "draft.txt", "--update=draft"]);

      yield* run(["get", "draft", "--to", "newest.txt"]);
      yield* run(["get", "draft", "--version", "1", "--to", "old.txt"]);
      yield* run(["get", first.link, "--to", "linked.txt"]);
      const absent = yield* reportedBy(["get", "draft", "--version", "9"]);

      assert.strictEqual(yield* read("newest.txt"), "second");
      assert.strictEqual(yield* read("old.txt"), "first");
      assert.strictEqual(yield* read("linked.txt"), "first");
      assert.strictEqual(absent.error.code, "NotFound");
    })
  );

  it.effect("saves into a folder under the original name", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json } = yield* Bench;
      yield* write("inside.txt", "inside");
      const put = yield* json(Described, ["put", "inside.txt"]);
      yield* fs.makeDirectory(file("folder"));
      const saved = yield* json(Saved, ["get", put.id, "--to", "folder"]);

      assert.strictEqual(saved.path, file("folder/inside.txt"));
      assert.strictEqual(yield* read("folder/inside.txt"), "inside");
    })
  );

  it.effect("replaces an existing file only with --force", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      yield* write("mine.txt", "from the server");
      const put = yield* json(Described, ["put", "mine.txt"]);
      yield* write("mine.txt", "edited here");
      const refused = yield* reportedBy(["get", put.id]);

      assert.strictEqual(refused.code, 1);
      assert.strictEqual(refused.error.code, "AlreadyExists");
      assert.strictEqual(yield* read("mine.txt"), "edited here");

      yield* run(["get", put.id, "--force"]);
      assert.strictEqual(yield* read("mine.txt"), "from the server");
    })
  );

  it.effect("rejects a damaged download and leaves nothing behind", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { data, file, json } = yield* Bench;
      const contents = "intact contents";
      const sha256 = yield* write("damaged.txt", contents);
      const put = yield* json(Described, ["put", "damaged.txt"]);
      const blob = `${data}/blobs/${sha256.slice(0, 2)}/${sha256}`;
      yield* fs.remove(blob);
      yield* fs.writeFileString(blob, contents.replace("intact", "broken"));

      const rejected = yield* reportedBy([
        "get",
        put.id,
        "--to",
        "arrived.txt",
      ]);

      assert.strictEqual(rejected.error.code, "Corrupted");
      assert.isFalse(yield* fs.exists(file("arrived.txt")));

      const left = yield* fs.readDirectory(file("."));
      assert.isFalse(left.some((name) => name.startsWith(".carry-")));
    })
  );

  it.effect("uses the name in the link when contents are shared", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json, run, url } = yield* Bench;
      yield* write("report.txt", "shared contents");
      const report = yield* json(Described, ["put", "report.txt"]);
      yield* write("other.txt", "shared contents");
      yield* json(Described, ["put", "other.txt"]);
      yield* fs.makeDirectory(file("dest"));
      yield* write("dest/other.txt", "keep this");
      yield* run(["get", report.link, "--to", "dest/", "--force"]);

      const hash = report.sha256.slice(0, 16);

      const unnamed = yield* reportedBy(["get", `${url}/f/${hash}`]);

      assert.strictEqual(yield* read("dest/report.txt"), "shared contents");
      assert.strictEqual(yield* read("dest/other.txt"), "keep this");
      assert.strictEqual(unnamed.error.code, "Ambiguous");
    })
  );

  it.effect("saves under the link's name when no version has it", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json, run, url } = yield* Bench;
      yield* write("second.txt", "only once");
      const second = yield* json(Described, ["put", "second.txt"]);
      yield* fs.makeDirectory(file("under"));
      yield* write("under/second.txt", "keep this");
      const link = `${url}/f/${second.sha256.slice(0, 16)}`;

      for (const name of ["first.txt", "..%2Fup.txt"]) {
        yield* run(["get", `${link}/${name}`, "--to", "under", "--force"]);
      }

      assert.strictEqual(yield* read("under/first.txt"), "only once");
      assert.strictEqual(yield* read("under/.._up.txt"), "only once");
      assert.strictEqual(yield* read("under/second.txt"), "keep this");
      assert.isFalse(yield* fs.exists(file("up.txt")));
    })
  );

  it.effect("treats a trailing slash as a folder", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      yield* write("slash.txt", "slash");
      const put = yield* json(Described, ["put", "slash.txt"]);
      yield* write("plain", "a regular file");

      const refused = yield* reportedBy([
        "get",
        put.id,
        "--to",
        "plain/",
        "--force",
      ]);

      assert.strictEqual(refused.error.code, "NotAFolder");
      assert.strictEqual(yield* read("plain"), "a regular file");
    })
  );

  it.effect("prints no control characters from the path", () =>
    Effect.gen(function* test() {
      const { json, run } = yield* Bench;
      yield* write("colour.txt", "colour");
      const put = yield* json(Described, ["put", "colour.txt"]);
      const saved = yield* run(["get", put.id, "--to", "\u001B[31mred.txt"]);

      assert.strictEqual(saved.code, 0);
      assert.notInclude(saved.stdout, "\u001B");
      assert.strictEqual(yield* read("\u001B[31mred.txt"), "colour");
    })
  );

  it.effect("leaves no empty file when renaming fails", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json, url } = yield* Bench;
      yield* write("renamed.txt", "renamed");
      const put = yield* json(Described, ["put", "renamed.txt"]);
      const target = file("arrives.txt");

      yield* get({
        force: false,
        noExtract: false,
        reference: put.id,
        to: Option.some(target),
        version: Option.none(),
      }).pipe(
        Effect.provideService(Json, true),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          rename: (from) => fs.rename(from, "/proc/nowhere"),
        }),
        Effect.provide([
          Layer.provideMerge(Carryall.layer(url), BunHttpClient.layer),
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { CARRYALL_URL: url } })
          ),
        ]),
        Effect.exit
      );

      const contents = yield* fs
        .readFileString(target)
        .pipe(Effect.orElseSucceed(() => null));

      assert.notStrictEqual(contents, "");
    })
  );

  it.effect("says when nothing matches", () =>
    Effect.gen(function* test() {
      const { run } = yield* Bench;
      const result = yield* run(["get", "nothing-here"]);

      assert.deepStrictEqual(result, {
        code: 1,
        stderr: "carry: Couldn't find nothing-here.\n",
        stdout: "",
      });
    })
  );
});
