import { assert, layer } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import type { Line } from "./support.ts";
import {
  Bench,
  Described,
  hashOf,
  read,
  reportedBy,
  write,
} from "./support.ts";

const megabyte = 1_000_000;

const largeFile = (seed: number) => {
  const bytes = Buffer.alloc(100 * megabyte);

  for (let at = 0; at < bytes.length; at += 4096) {
    bytes.writeUInt32LE(at + seed, at);
  }

  return bytes;
};

const killDuring = Effect.fnUntraced(function* killDuring(
  line: Line,
  args: readonly string[],
  after: number
) {
  const { start } = yield* Bench;
  line.stallAfter = after;
  const child = yield* start(args, line);

  yield* Effect.sleep("20 millis").pipe(
    Effect.repeat({ until: () => line.forwarded > after })
  );

  yield* child.kill({ killSignal: "SIGKILL" });
  line.stallAfter = Number.POSITIVE_INFINITY;
  line.forwarded = 0;
});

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
      const { json } = yield* Bench;
      const sha256 = yield* write("data.csv", "a,b");

      const described = yield* json(Described, [
        "put",
        "data.csv",
        "--keep",
        "--name",
        "renamed.csv",
      ]);

      assert.strictEqual(described.sha256, sha256);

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

  it.effect("packs a folder that unpacks to the same files", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { file, json, run } = yield* Bench;
      yield* fs.makeDirectory(file("site/deep"), { recursive: true });
      yield* write("site/index.html", "<p>");
      yield* write("site/deep/a b.txt", "nested");
      const described = yield* json(Described, ["put", "site/"]);
      yield* run(["get", described.id]);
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

  it.effect("continues after being killed", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const bench = yield* Bench;
      const line = yield* bench.line;
      const sha256 = yield* write("large.bin", largeFile(1));
      yield* killDuring(line, ["put", "large.bin"], 70 * megabyte);

      const described = yield* bench.json(
        Described,
        ["put", "large.bin"],
        line
      );

      assert.strictEqual(described.sha256, sha256);
      assert.isBelow(line.forwarded, 45 * megabyte);
      assert.deepStrictEqual(yield* fs.readDirectory(bench.state), []);

      yield* bench.run(["get", described.id, "--to", "large-copy.bin"]);
      assert.strictEqual(yield* hashOf("large-copy.bin"), sha256);
    }).pipe(Effect.scoped)
  );

  it.effect("starts over when the server no longer has the upload", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { json, line: open, state } = yield* Bench;
      const line = yield* open;
      const sha256 = yield* write("gone.bin", Buffer.alloc(2 * megabyte, 1));
      yield* killDuring(line, ["put", "gone.bin"], megabyte);
      const [saved = ""] = yield* fs.readDirectory(state);
      yield* fs.writeFileString(`${state}/${saved}`, "gone");
      const described = yield* json(Described, ["put", "gone.bin"], line);

      assert.strictEqual(described.sha256, sha256);
    }).pipe(Effect.scoped)
  );

  it.effect("starts over when the file changed", () =>
    Effect.gen(function* test() {
      const fs = yield* FileSystem.FileSystem;
      const { json, line: open, state } = yield* Bench;
      const line = yield* open;
      yield* write("changed.bin", Buffer.alloc(2 * megabyte, 2));
      yield* killDuring(line, ["put", "changed.bin"], megabyte);
      const sha256 = yield* write("changed.bin", Buffer.alloc(2 * megabyte, 3));
      const described = yield* json(Described, ["put", "changed.bin"], line);

      assert.strictEqual(described.sha256, sha256);

      for (const name of yield* fs.readDirectory(state)) {
        yield* fs.remove(`${state}/${name}`);
      }
    }).pipe(Effect.scoped)
  );

  it.effect("survives a dropped connection in one run", () =>
    Effect.gen(function* test() {
      const bench = yield* Bench;
      const line = yield* bench.line;
      const sha256 = yield* write("dropped.bin", largeFile(2));
      line.cutAfter = 80 * megabyte;

      const described = yield* bench.json(
        Described,
        ["put", "dropped.bin"],
        line
      );

      assert.strictEqual(described.sha256, sha256);
      assert.isBelow(line.forwarded, 130 * megabyte);
    }).pipe(Effect.scoped)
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
