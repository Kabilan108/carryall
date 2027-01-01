import { Carryall } from "@carryall/client/api";
import { Alias, ItemId } from "@carryall/contracts/domain";
import { BunHttpClient } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { Clock, Effect, FileSystem, Layer } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Bench, Described, Put, read, reportedBy, write } from "./support.ts";

const today = Clock.currentTimeMillis.pipe(
  Effect.map((now) =>
    new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(now)
  )
);

const agentVariables: [string, string][] = [
  ["AI_AGENT", "x"],
  ["CLAUDECODE", "1"],
  ["CODEX_THREAD_ID", "x"],
  ["T3CODE_THREAD_ID", "x"],
  ["CARRYALL_AGENT", "1"],
];

layer(Bench.layer, { excludeTestServices: true })("carry put", (it) => {
  it.effect("prints the name, size and link, and nothing on stderr", () =>
    Effect.gen(function* test() {
      const { run, url } = yield* Bench;
      const sha256 = yield* write("notes one.txt", "hello");
      const result = yield* run(["put", "notes one.txt"]);

      assert.deepStrictEqual(result, {
        code: 0,
        stderr: "",
        stdout: `notes one.txt  5 B\n${url}/f/${sha256.slice(0, 16)}/notes%20one.txt\n`,
      });
    })
  );

  it.effect("describes the upload as JSON", () =>
    Effect.gen(function* test() {
      const { json, url } = yield* Bench;
      const sha256 = yield* write("data.csv", "a,b");

      const described = yield* json(Described, [
        "put",
        "data.csv",
        "--keep",
        "--name",
        "renamed.csv",
      ]);

      assert.strictEqual(described.sha256, sha256);
      assert.strictEqual(described.latest, `${url}/i/${described.id}/latest`);

      assert.deepInclude(described, {
        addedBy: "you",
        expiresAt: null,
        from: "testbox",
        kept: true,
        kind: "file",
        name: "renamed.csv",
        size: 3,
        version: 1,
      });
    })
  );

  it.effect("always makes a new item without a name", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      yield* write("plain.txt", "plain");
      const first = yield* json(Put, ["put", "plain.txt"]);
      const second = yield* json(Put, ["put", "plain.txt"]);

      assert.notStrictEqual(second.id, first.id);
      assert.strictEqual(second.outcome, "created");
      assert.isNull(second.previous);
    })
  );

  it.effect("creates with --as, then says what has the name", () =>
    Effect.gen(function* test() {
      const { json, run, url } = yield* Bench;
      yield* write("app-release.apk", "one");
      const first = yield* run(["put", "app-release.apk", "--as", "koma"]);
      yield* write("other.txt", "two");
      const clash = yield* run(["put", "other.txt", "--as=koma"]);
      const reported = yield* reportedBy(["put", "other.txt", "--as", "koma"]);
      const kept = yield* json(Described, ["keep", "koma"]);
      const day = yield* today;

      assert.match(first.stdout, /^app-release\.apk {2}3 B\n.*\n.*\n$/u);
      assert.include(first.stdout, `${url}/koma/latest\n`);
      assert.strictEqual(clash.code, 1);
      assert.strictEqual(clash.stdout, "");
      assert.strictEqual(
        clash.stderr,
        `carry: "koma" is already used by app-release.apk, added from testbox on ${day}. To add a new version of it, use --update koma. Otherwise choose another name.\n`
      );
      assert.strictEqual(reported.error.code, "AliasTaken");
      assert.strictEqual(kept.version, 1);
    })
  );

  it.effect("doesn't suggest --update when a web link has the name", () =>
    Effect.gen(function* test() {
      const { json, url } = yield* Bench;
      const { id } = yield* json(Described, ["put", "https://example.com/x"]);

      yield* Effect.gen(function* rename() {
        const { items } = yield* Carryall;

        yield* items.update({
          params: { id: ItemId.make(id) },
          payload: { alias: Alias.make("site") },
        });
      }).pipe(
        Effect.provide(
          Carryall.layer(url).pipe(Layer.provide(BunHttpClient.layer))
        )
      );

      yield* write("site.txt", "site");
      const taken = yield* reportedBy(["put", "site.txt", "--as", "site"]);
      const update = yield* reportedBy(["put", "site.txt", "--update", "site"]);

      assert.strictEqual(
        taken.error.message,
        `"site" is already used by example.com/x, added from testbox on ${yield* today}. Choose another name.`
      );
      assert.strictEqual(update.error.code, "Refused");
    })
  );

  it.effect("creates, adds or leaves a version with --update", () =>
    Effect.gen(function* test() {
      const { json, run, url } = yield* Bench;
      const args = ["put", "build.apk", "--update", "build"];
      const sha256 = yield* write("build.apk", "one");
      const created = yield* run(args);
      yield* write("build.apk", "two");
      const added = yield* run(args);
      const unchanged = yield* run(args);
      const again = yield* json(Put, args);
      yield* write("build.apk", "three");
      const third = yield* json(Put, args);
      const day = yield* today;

      assert.deepStrictEqual(created, {
        code: 0,
        stderr: "",
        stdout: `build.apk  3 B\n${url}/f/${sha256.slice(0, 16)}/build.apk\n${url}/build/latest\nCreated build. Nothing had that name.\n`,
      });

      assert.include(
        added.stdout,
        `/build/latest\nAdded a new version to build. The previous one was added from testbox on ${day}.\n`
      );

      assert.include(
        unchanged.stdout,
        `/build/latest\nbuild already has these contents, added from testbox on ${day}. No version was added.\n`
      );

      assert.deepInclude(again, {
        outcome: "unchanged",
        previous: null,
        version: 2,
      });

      assert.deepInclude(third, { outcome: "added", version: 3 });
      assert.strictEqual(third.previous?.from, "testbox");
    })
  );

  it.effect("updates by ID or link, or creates nothing", () =>
    Effect.gen(function* test() {
      const { json, run, url } = yield* Bench;
      yield* write("target.txt", "version 1");
      const first = yield* json(Put, ["put", "target.txt"]);
      const unknown = "0b0e7a52-5c1f-4f0e-9d43-6f6f3c1f2a10";
      const before = yield* run(["ls"]);

      for (const missing of [
        unknown,
        unknown.toUpperCase(),
        `${url}/i/${unknown}`,
        `${url}/nobody/latest`,
        `${url}/f/0123456789abcdef/target.txt`,
        "nobody/latest",
      ]) {
        const refused = yield* reportedBy([
          "put",
          "target.txt",
          "--update",
          missing,
        ]);

        assert.strictEqual(refused.error.code, "NotFound", missing);
      }

      assert.strictEqual((yield* run(["ls"])).stdout, before.stdout);

      for (const [index, reference] of [
        first.id,
        first.latest,
        first.link,
      ].entries()) {
        yield* write("target.txt", `version ${index + 2}`);

        const updated = yield* json(Put, [
          "put",
          "target.txt",
          "--update",
          reference,
        ]);

        assert.strictEqual(updated.id, first.id);
        assert.strictEqual(updated.version, index + 2);
      }

      yield* write("target.txt", "last");
      const last = yield* run(["put", "target.txt", "--update", first.id]);
      assert.include(last.stdout, "Added a new version to target.txt. ");
    })
  );

  it.effect("updates an item whose name looks like an ID", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      const name = "5f3c2f0a-7a39-4b43-8a43-1c9b1f0f7d11";
      yield* write("odd.txt", "one");
      const first = yield* json(Put, ["put", "odd.txt", "--as", name]);
      yield* write("odd.txt", "two");
      const second = yield* json(Put, ["put", "odd.txt", "--update", name]);

      assert.strictEqual(first.alias, name);
      assert.strictEqual(second.id, first.id);
      assert.strictEqual(second.version, 2);
    })
  );

  it.effect("lets only one of several --as at once win", () =>
    Effect.gen(function* test() {
      const { run } = yield* Bench;
      const names = ["race-1.txt", "race-2.txt", "race-3.txt"];

      for (const name of names) {
        yield* write(name, name);
      }

      const results = yield* Effect.forEach(
        names,
        (name) => run(["put", name, "--as", "race"]),
        { concurrency: "unbounded" }
      );

      assert.sameMembers(
        results.map(({ code }) => code),
        [0, 1, 1]
      );

      for (const { stderr } of results.filter(({ code }) => code === 1)) {
        assert.include(stderr, '"race" is already used by race-');
      }
    })
  );

  it.effect("names folders like files", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { file, json } = yield* Bench;
      yield* fs.makeDirectory(file("pages"));
      yield* write("pages/index.html", "<p>");
      const first = yield* json(Put, ["put", "pages", "--as", "pages"]);
      const clash = yield* reportedBy(["put", "pages", "--as", "pages"]);
      yield* write("pages/index.html", "<b>");
      const second = yield* json(Put, ["put", "pages", "--update", "pages"]);

      assert.strictEqual(first.outcome, "created");
      assert.include(clash.error.message, "pages.tar.zst");
      assert.strictEqual(second.outcome, "added");
      assert.strictEqual(second.kind, "folder");
      assert.strictEqual(second.version, 2);
    })
  );

  it.effect("sends an empty file", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      yield* write("empty", "");
      const described = yield* json(Described, ["put", "empty"]);

      assert.strictEqual(described.size, 0);
    })
  );

  it.effect("stores stdin as text, or as a file when it is named", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      const input = "from a pipe\n";
      const text = yield* json(Described, ["put", "-"], { input });

      const named = yield* json(
        Described,
        ["put", "-", "--name", "report.json"],
        { input }
      );

      assert.deepInclude(text, { kind: "text", name: "stdin.txt", size: 12 });
      assert.deepInclude(named, { kind: "file", name: "report.json" });
    })
  );

  it.effect("packs a folder that other tools can unpack", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { file, json, run } = yield* Bench;
      yield* fs.makeDirectory(file("site/deep"), { recursive: true });
      yield* write("site/index.html", "<p>");
      yield* write("site/deep/a b.txt", "nested");
      const described = yield* json(Described, ["put", "site/"]);
      yield* run(["get", described.id, "--no-extract"]);
      yield* fs.makeDirectory(file("out"));

      yield* spawner.string(
        ChildProcess.make("tar", [
          "--zstd",
          "-xf",
          file("site.tar.zst"),
          "-C",
          file("out"),
        ])
      );

      assert.strictEqual(described.kind, "folder");
      assert.strictEqual(described.name, "site.tar.zst");
      assert.strictEqual(yield* read("out/site/index.html"), "<p>");
      assert.strictEqual(yield* read("out/site/deep/a b.txt"), "nested");
    })
  );

  it.effect("adds a web link", () =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;

      const described = yield* json(Described, [
        "put",
        "https://example.com/a?b=c",
      ]);

      const refused = yield* reportedBy([
        "put",
        "https://example.com",
        "--as",
        "example",
      ]);

      assert.strictEqual(described.kind, "link");
      assert.strictEqual(described.url, "https://example.com/a?b=c");
      assert.match(described.link, /\/i\/[^/]+$/u);

      const update = yield* reportedBy([
        "put",
        "https://example.com",
        "--update",
        "example",
      ]);

      assert.strictEqual(refused.error.code, "NotForLinks");
      assert.strictEqual(update.error.code, "NotForLinks");
    })
  );

  it.effect.each(agentVariables)("is labelled agent by %s", ([name, value]) =>
    Effect.gen(function* test() {
      const { json } = yield* Bench;
      yield* write(`${name}.txt`, name);

      const described = yield* json(Described, ["put", `${name}.txt`], {
        env: { [name]: value },
      });

      assert.strictEqual(described.addedBy, "agent");
    })
  );

  it.effect("works when nothing can be remembered", () =>
    Effect.gen(function* test() {
      const { run } = yield* Bench;
      yield* write("stateless.txt", "stateless");

      const result = yield* run(["put", "stateless.txt"], {
        env: { XDG_STATE_HOME: "/proc/nowhere" },
      });

      assert.strictEqual(result.code, 0);
    })
  );

  it.effect("reports problems as one JSON error", () =>
    Effect.gen(function* test() {
      yield* write("reserved.txt", "reserved");
      const missing = yield* reportedBy(["put", "missing.txt"]);

      const reserved = yield* reportedBy([
        "put",
        "reserved.txt",
        "--as",
        "api",
      ]);

      const invalid = yield* reportedBy(["put", "x", "--as", "Not Valid"]);

      const invalidUpdate = yield* reportedBy([
        "put",
        "reserved.txt",
        "--update",
        "Not Valid",
      ]);

      const reservedUpdate = yield* reportedBy([
        "put",
        "reserved.txt",
        "--update",
        "api",
      ]);

      const both = yield* reportedBy([
        "put",
        "reserved.txt",
        "--as",
        "one",
        "--update",
        "one",
      ]);

      const nothing = yield* reportedBy(["put"]);
      const unset = yield* reportedBy(["status"], { url: "" });

      const offline = yield* reportedBy(["status"], {
        url: "http://127.0.0.1:1",
      });

      assert.strictEqual(missing.error.code, "FileNotFound");
      assert.include(missing.error.message, "missing.txt");
      assert.strictEqual(missing.stdout, "");
      assert.strictEqual(missing.code, 1);
      assert.strictEqual(reserved.error.code, "Refused");
      assert.strictEqual(invalid.error.code, "InvalidArguments");
      assert.strictEqual(invalidUpdate.error.code, "InvalidArguments");
      assert.strictEqual(reservedUpdate.error.code, "Refused");
      assert.strictEqual(both.error.code, "InvalidArguments");
      assert.strictEqual(nothing.error.code, "InvalidArguments");
      assert.strictEqual(unset.error.code, "NotConfigured");
      assert.strictEqual(offline.error.code, "Unreachable");
    })
  );
});
