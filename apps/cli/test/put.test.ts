import { assert, layer } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Bench, Described, read, reportedBy, write } from "./support.ts";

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

  it.effect("adds versions with --as and prints both links", () =>
    Effect.gen(function* test() {
      const { json, run, url } = yield* Bench;
      yield* write("koma.apk", "one");
      const first = yield* json(Described, ["put", "koma.apk", "--as", "koma"]);
      yield* write("koma.apk", "two");
      const second = yield* json(Described, ["put", "koma.apk", "--as=koma"]);
      const again = yield* run(["put", "koma.apk", "--as", "koma"]);

      assert.strictEqual(second.id, first.id);
      assert.strictEqual(second.version, 2);
      assert.strictEqual(second.latest, `${url}/koma/latest`);
      assert.strictEqual(
        again.stdout,
        `koma.apk  3 B\n${second.link}\n${url}/koma/latest\n`
      );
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
      assert.strictEqual(refused.error.code, "NotForLinks");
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
      assert.strictEqual(nothing.error.code, "InvalidArguments");
      assert.strictEqual(unset.error.code, "NotConfigured");
      assert.strictEqual(offline.error.code, "Unreachable");
    })
  );
});
