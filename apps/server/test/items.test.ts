import { Alias, ItemId } from "@carryall/contracts/domain";
import {
  filePath,
  itemPath,
  latestPath,
  newestPath,
} from "@carryall/contracts/routes";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Predicate, Result } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { Target } from "../src/items.ts";
import {
  TestPlatform,
  alias,
  bytes,
  createUpload,
  filesIn,
  newAlias,
  put,
  request,
  sendContent,
  settled,
  sha256,
  startServer,
  temporaryFolder,
  upload,
} from "./harness.ts";

const linkRequest = {
  addedBy: "you",
  kept: true,
  requestId: "1f85d383-46be-4397-84a2-4d63843d6e95",
  url: "https://example.com/",
} as const;

describe("items", () => {
  it.effect("stay separate even with the same name and contents", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const first = yield* put(server, { contents: "same" });
      const second = yield* put(server, { contents: "same" });

      assert.notStrictEqual(second.id, first.id);
      const { items } = yield* server.api.items.list({ query: {} });
      assert.strictEqual(items?.length, 2);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("gain versions through an alias and keep fixed links", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = alias("koma");
      const first = yield* put(server, { contents: "one", target });
      yield* TestClock.adjust("1 minute");

      const second = yield* put(server, {
        contents: "two",
        fileName: "newer.txt",
        target,
      });

      assert.strictEqual(second.id, first.id);
      assert.strictEqual(second.name, "newer.txt");
      assert.isAbove(second.updatedAt, first.updatedAt);

      assert.deepStrictEqual(
        second.versions.map(({ number }) => number),
        [2, 1]
      );

      assert.strictEqual(second.versions[0].thumbnail, "pending");
      assert.isNull(second.versions[0].pageCount);

      const fixed = yield* request(
        server,
        "GET",
        filePath(first.versions[0].sha256, "note.txt")
      );

      const latest = yield* request(
        server,
        "GET",
        latestPath(Alias.make("koma"))
      );

      assert.strictEqual(fixed.body, "one");
      assert.strictEqual(latest.body, "two");
      assert.strictEqual(latest.status, 200);
      assert.strictEqual(latest.headers["cache-control"], "no-store");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("say what each upload did", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = alias("koma");
      const created = yield* upload(server, { contents: "one", target });
      yield* TestClock.adjust("1 minute");
      const unchanged = yield* upload(server, { contents: "one", target });
      const added = yield* upload(server, { contents: "two", target });
      const [version] = created.item.versions;

      assert.strictEqual(created.outcome, "created");
      assert.isNull(created.previous);
      assert.strictEqual(unchanged.outcome, "unchanged");
      assert.isNull(unchanged.previous);
      assert.strictEqual(unchanged.version.number, 1);
      assert.strictEqual(added.outcome, "added");
      assert.strictEqual(added.version.number, 2);

      assert.deepStrictEqual(added.previous, {
        createdAt: version.createdAt,
        from: version.from,
      });
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("keep a new alias to themselves", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = newAlias("koma");
      const late = yield* createUpload(server, { contents: "late", target });
      yield* sendContent(server, late.id, 0, bytes("late"));
      const first = yield* put(server, { contents: "one", target });
      assert.strictEqual(first.alias, "koma");

      const clashes = [
        yield* createUpload(server, { contents: "one", target }).pipe(
          Effect.flip
        ),
        yield* server.api.uploads
          .get({ params: { id: late.id } })
          .pipe(Effect.flip),
        yield* server.api.uploads
          .finish({ params: { id: late.id }, payload: { sha256: null } })
          .pipe(Effect.flip),
      ];

      for (const clash of clashes) {
        assert(Predicate.isTagged(clash, "AliasTaken"));
        assert.strictEqual(clash.item.id, first.id);
      }

      yield* server.api.items.remove({ params: { id: first.id } });

      const { item } = yield* server.api.uploads.finish({
        params: { id: late.id },
        payload: { sha256: null },
      });

      assert.strictEqual(item.alias, "koma");
      assert.strictEqual(item.versions.length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("give a new alias to one of several uploads at once", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const uploads = yield* Effect.forEach(["a", "b", "c", "d"], (contents) =>
        createUpload(server, { contents, target: newAlias("koma") }).pipe(
          Effect.tap(({ id }) => sendContent(server, id, 0, bytes(contents)))
        )
      );

      const results = yield* Effect.forEach(
        uploads,
        ({ id }) =>
          server.api.uploads
            .finish({ params: { id }, payload: { sha256: null } })
            .pipe(Effect.result),
        { concurrency: "unbounded" }
      );

      const { items } = yield* server.api.items.list({ query: {} });
      assert.strictEqual(results.filter(Result.isSuccess).length, 1);
      assert.strictEqual(items?.length, 1);
      assert.strictEqual(items?.[0]?.versions.length, 1);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("say what happened when uploads to a free alias race", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const results = yield* Effect.forEach(
        ["a", "b", "c", "d"],
        (contents) => upload(server, { contents, target: alias("koma") }),
        { concurrency: "unbounded" }
      );

      const byNumber = results.toSorted(
        (left, right) => left.version.number - right.version.number
      );

      assert.deepStrictEqual(
        byNumber.map(({ outcome, version }) => [version.number, outcome]),
        [
          [1, "created"],
          [2, "added"],
          [3, "added"],
          [4, "added"],
        ]
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("don't change when the newest contents arrive again", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = alias("koma");
      const { id } = yield* put(server, { contents: "one", target });
      const first = yield* settled(server, id);
      const before = yield* server.api.items.list({ query: {} });
      yield* TestClock.adjust("1 minute");

      assert.deepStrictEqual(
        yield* put(server, { contents: "one", target }),
        first
      );

      const after = yield* server.api.items.list({
        query: { since: before.revision },
      });

      assert.isNull(after.items);
      assert.strictEqual(after.revision, before.revision);

      const kept = yield* put(server, { contents: "one", kept: true, target });
      assert.isTrue(kept.kept);
      assert.strictEqual(kept.versions.length, 1);
      assert.isNull(kept.versions[0].expiresAt);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("never reuse version numbers", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* put(server, { contents: "one" });
      const target = Target.cases.Item.make({ id });
      yield* put(server, { contents: "two", target });

      yield* server.api.items.removeVersion({ params: { id, number: 2 } });
      const item = yield* put(server, { contents: "three", target });
      assert.strictEqual(item.versions[0].number, 3);

      yield* server.api.items.removeVersion({ params: { id, number: 1 } });
      yield* server.api.items.removeVersion({ params: { id, number: 3 } });

      const gone = yield* server.api.items
        .get({ params: { id } })
        .pipe(Effect.flip);

      assert.strictEqual(gone._tag, "NotFound");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("stay kept when a later upload doesn't ask for it", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = alias("koma");
      yield* put(server, { contents: "one", kept: true, target });
      const item = yield* put(server, { contents: "two", target });

      assert.isTrue(item.kept);
      assert.isTrue(item.versions.every(({ expiresAt }) => expiresAt === null));
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("accept only free aliases", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      yield* put(server, { contents: "one", target: alias("koma") });
      const { id } = yield* put(server, { contents: "two" });

      const rename = (name: string) =>
        server.api.items.update({
          params: { id },
          payload: { alias: Alias.make(name) },
        });

      const taken = yield* rename("koma").pipe(Effect.flip);
      assert.strictEqual(taken._tag, "AliasTaken");
      const reserved = yield* rename("assets").pipe(Effect.flip);
      assert.strictEqual(reserved._tag, "Refused");

      assert.strictEqual((yield* rename("other")).alias, "other");

      const cleared = yield* server.api.items.update({
        params: { id },
        payload: { alias: null },
      });

      assert.isNull(cleared.alias);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect(
    "are listed newest first, with a revision that follows changes",
    () =>
      Effect.gen(function* test() {
        const folder = yield* temporaryFolder;
        const server = yield* startServer(folder);
        const old = yield* put(server, { contents: "one" });
        yield* TestClock.adjust("1 minute");
        const recent = yield* put(server, { contents: "two" });
        const { items, revision } = yield* server.api.items.list({ query: {} });

        assert.deepStrictEqual(
          items?.map(({ id }) => id),
          [recent.id, old.id]
        );

        yield* server.api.items.remove({ params: { id: old.id } });

        const next = yield* server.api.items.list({
          query: { since: revision },
        });

        assert.isAbove(next.revision, revision);
        assert.strictEqual(next.items?.length, 1);
      }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("can be web links, but only http and https ones", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const add = (url: string) =>
        server.api.items.addLink({
          payload: { addedBy: "agent", kept: false, url },
        });

      const link = yield* add("https://example.com/a?b=1");
      assert.strictEqual(link.kind, "link");
      assert.strictEqual(link.url, "https://example.com/a?b=1");
      assert.strictEqual(link.name, "example.com/a?b=1");
      assert.strictEqual(link.versions[0].addedBy, "agent");

      const file = yield* request(
        server,
        "GET",
        filePath(link.versions[0].sha256, link.name)
      );

      assert.strictEqual(file.body, "https://example.com/a?b=1");

      for (const url of ["data:text/html,x", "file:///etc/passwd", "nope"]) {
        const refused = yield* add(url).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "Refused");
      }

      const version = yield* createUpload(server, {
        contents: "x",
        target: Target.cases.Item.make({ id: link.id }),
      }).pipe(Effect.flip);

      assert.strictEqual(version._tag, "Refused");
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("create one link when copies of a request arrive together", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;
      const server = yield* startServer(folder);
      const { requestId, ...unkeyed } = linkRequest;
      const first = yield* server.api.items.addLink({ payload: unkeyed });
      yield* settled(server, first.id);
      const second = yield* server.api.items.addLink({ payload: unkeyed });
      assert.notStrictEqual(first.id, second.id);
      const before = yield* server.api.items.list({ query: {} });

      const copies = yield* Effect.forEach(
        [requestId, requestId.toUpperCase(), requestId, requestId],
        (id) =>
          server.api.items.addLink({ payload: { ...unkeyed, requestId: id } }),
        { concurrency: "unbounded" }
      );

      const after = yield* server.api.items.list({ query: {} });
      assert.strictEqual(after.revision, before.revision + 1);
      assert.strictEqual(after.items?.length, 3);
      assert.strictEqual(new Set(copies.map(({ id }) => id)).size, 1);
      assert.isTrue(copies.every(({ versions }) => versions.length === 1));
      assert.deepStrictEqual(yield* filesIn(`${folder}/uploads`), []);

      const another = yield* server.api.items.addLink({
        payload: { ...unkeyed, requestId: first.id },
      });

      assert.notStrictEqual(another.id, first.id);
      assert.notStrictEqual(another.id, copies[0]?.id);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("return the current link on retry after a restart", () =>
    Effect.gen(function* test() {
      const folder = yield* temporaryFolder;

      const current = yield* Effect.gen(function* beforeRestart() {
        const server = yield* startServer(folder);

        const { id } = yield* server.api.items.addLink({
          payload: linkRequest,
        });

        yield* settled(server, id);

        return yield* server.api.items.update({
          params: { id },
          payload: { alias: Alias.make("saved"), kept: false },
        });
      }).pipe(Effect.scoped);

      yield* TestClock.adjust("1 minute");
      const server = yield* startServer(folder);
      const before = yield* server.api.items.list({ query: {} });

      const retry = yield* server.api.items.addLink({
        payload: { ...linkRequest, url: "https://EXAMPLE.com:443" },
      });

      assert.deepStrictEqual(retry, current);
      const other = "https://example.com/#different";

      const refused = yield* server.api.items
        .addLink({
          payload: { ...linkRequest, url: other },
        })
        .pipe(Effect.flip);

      assert.strictEqual(refused._tag, "Refused");
      assert.deepStrictEqual(
        yield* server.api.items.list({ query: {} }),
        before
      );
      assert.deepStrictEqual(yield* filesIn(`${folder}/uploads`), []);
      const blobs = yield* filesIn(`${folder}/blobs`);
      assert.isFalse(blobs.some((name) => name.endsWith(sha256(other))));

      yield* server.api.items.remove({ params: { id: current.id } });

      const recreated = yield* server.api.items.addLink({
        payload: linkRequest,
      });

      assert.isTrue(recreated.kept);
      assert.isNull(recreated.alias);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("require a UUID v4 when a link request ID is present", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      for (const requestId of [
        null,
        "invalid",
        "1f85d383-46be-7397-84a2-4d63843d6e95",
        "1f85d383-46be-4397-04a2-4d63843d6e95",
      ]) {
        const { status } = yield* HttpClientRequest.post(
          `${server.url}/api/links`
        ).pipe(
          HttpClientRequest.setHeader("x-carryall", "1"),
          HttpClientRequest.bodyJsonUnsafe({ ...linkRequest, requestId }),
          HttpClient.execute
        );

        assert.strictEqual(status, 400);
      }

      assert.deepStrictEqual(
        (yield* server.api.items.list({ query: {} })).items,
        []
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("can be links too long for a file name", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const url = `https://example.com/?q=${"a".repeat(5000)}`;

      const link = yield* server.api.items.addLink({
        payload: { addedBy: "you", kept: false, url },
      });

      assert.strictEqual(link.url, url);

      const file = yield* request(
        server,
        "GET",
        filePath(link.versions[0].sha256, link.name)
      );

      assert.strictEqual(file.status, 200);
      assert.strictEqual(file.body, url);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("have a newest link without an alias", () =>
    Effect.gen(function* test() {
      const web = yield* temporaryFolder;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(`${web}/index.html`, "<main></main>");

      const server = yield* startServer(yield* temporaryFolder, {
        CARRYALL_WEB_DIR: web,
      });

      const first = yield* put(server, { contents: "one" });

      yield* put(server, {
        contents: "two",
        target: Target.cases.Item.make({ id: first.id }),
      });

      const newest = yield* request(server, "GET", newestPath(first));
      assert.strictEqual(newest.body, "two");
      assert.strictEqual(newest.headers["cache-control"], "no-store");

      assert.match(
        newest.headers["content-security-policy"] ?? "",
        /^sandbox;/u
      );

      const page = yield* request(server, "GET", itemPath(first.id));
      assert.strictEqual(page.body, "<main></main>");
      const missing = yield* request(server, "GET", "/i/nope/latest");
      assert.strictEqual(missing.status, 404);
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("are found by the start of every word in their name", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = alias("koma");

      const koma = yield* put(server, {
        contents: "one",
        fileName: "Koma-release (1).apk",
        target,
      });

      yield* put(server, { contents: "two", fileName: "other.apk", target });
      yield* put(server, { contents: "three", fileName: "prerelease.txt" });

      const hits = yield* server.api.system.search({
        query: { q: "REL kom" },
      });

      assert.strictEqual(hits.length, 1);
      assert.strictEqual(hits[0]?.itemId, koma.id);
      assert.strictEqual(hits[0]?.version, 1);

      assert.deepStrictEqual(
        hits[0]?.matches.map(({ before, hit }) => [before, hit]),
        [
          ["Koma-", "rel"],
          ["", "Kom"],
        ]
      );

      assert.deepStrictEqual(
        yield* server.api.system.search({ query: { q: " .* " } }),
        []
      );
    }).pipe(Effect.provide(TestPlatform))
  );

  it.effect("have no thumbnails or pages when they are plain text", () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const { id } = yield* put(server, { contents: "one" });
      const { versions } = yield* settled(server, id);
      assert.strictEqual(versions[0].thumbnail, "none");
      const base = `/api/items/${id}/versions/1`;

      for (const path of [`${base}/thumbnail`, `${base}/pages/1`]) {
        assert.strictEqual((yield* request(server, "GET", path)).status, 404);
      }

      const missing = yield* server.api.items
        .remove({ params: { id: ItemId.make("nope") } })
        .pipe(Effect.flip);

      assert.strictEqual(missing._tag, "NotFound");
    }).pipe(Effect.provide(TestPlatform))
  );
});
