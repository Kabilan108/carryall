import { TransferFailed } from "@carryall/client/uploader";
import { UploadTarget } from "@carryall/contracts/domain";
import { uploadContentPath } from "@carryall/contracts/routes";
import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
  TestPlatform,
  alias as byAlias,
  bytes,
  createUpload,
  newAlias,
  newItem,
  put,
  request,
  sendContent,
  sha256,
  startServer,
  temporaryFolder,
} from "../../server/test/harness.ts";
import {
  Destination,
  Job,
  aliasCheck,
  destination,
  runTransfer,
  savedDestination,
  shareOptions,
  transferProblem,
} from "../src/job.ts";
import { clientLayer } from "../src/platform.ts";

const contents = "a file from an Android share";

const body = bytes(contents);

it("reads native drafts, active files and failed links with absent SQLite columns", () => {
  const draft = {
    batch: "one",
    id: "first",
    kind: "file",
    fileName: "a.txt",
    size: body.length,
    mediaType: "text/plain",
    sent: 0,
    state: "draft",
    sha256: sha256(contents),
  };

  const options = destination({
    origin: "http://127.0.0.1:8500",
    target: newItem,
    kept: false,
  });

  const rows = [
    draft,
    { ...draft, id: "second", state: "sending", options, uploadId: "saved" },
    {
      ...draft,
      id: "third",
      state: "failed",
      kind: "link",
      options,
      url: "https://example.org/",
      problem: "Offline",
    },
  ];

  const decoded = Schema.decodeUnknownSync(Schema.Array(Job))(rows);
  assert.deepStrictEqual(
    decoded.map((row) => row.id),
    ["first", "second", "third"]
  );
  assert.strictEqual(decoded[1]?.uploadId, "saved");
  assert.strictEqual(decoded[2]?.problem, "Offline");
  assert.isFalse(Schema.is(Job)({ ...draft, size: -1 }));
});

const share = (origin: string) =>
  Job.make({
    batch: "one",
    id: "test",
    kind: "file",
    fileName: "a.txt",
    size: body.length,
    mediaType: "text/plain",
    sent: 0,
    state: "sending",
    sha256: sha256(contents),
    options: destination({ origin, target: newItem, kept: false }),
  });

it.effect(
  "replays a link share by job ID while keeping independent shares separate",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const url = "https://example.org/post";

      const send = (id: string) =>
        runTransfer({
          job: {
            ...share(server.url),
            id,
            kind: "link",
            url,
            size: bytes(url).length,
            sha256: sha256(url),
          },
          origin: server.url,
          started: () => Effect.die("unexpected reservation"),
          send: () => Effect.die("unexpected send"),
        }).pipe(Effect.provide(clientLayer(server.url)));

      const job = "b0724202-1443-459b-a132-ad91a7b008af";
      const first = yield* send(job);
      const replay = yield* send(job);
      const second = yield* send("fcda7233-b1b4-4b6c-a0ff-4b2b809e97a5");
      assert.strictEqual(replay.id, first.id);
      assert.strictEqual(replay.url, url);
      assert.notStrictEqual(second.id, first.id);
      assert.lengthOf(
        (yield* server.api.items.list({ query: {} })).items ?? [],
        2
      );
    }).pipe(Effect.provide(TestPlatform))
);

it.effect(
  "resumes the saved upload at the server offset and replays a lost finish reply without duplicates",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const target = newAlias("android-share");

      const { id } = yield* createUpload(server, {
        contents,
        target,
        kept: true,
        fileName: "a.txt",
      });

      yield* sendContent(server, id, 0, body.subarray(0, 4));

      const row = yield* Schema.decodeEffect(Job)({
        ...share(server.url),
        uploadId: id,
        options: destination({ origin: server.url, target, kept: true }),
      });

      let sends = 0;

      const resume = runTransfer({
        job: row,
        origin: server.url,
        started: (uploadId) =>
          Effect.sync(() => {
            assert.strictEqual(uploadId, id);
          }),
        send: ({ path, start, end }) => {
          sends += 1;
          assert.strictEqual(start, 4);
          assert.strictEqual(end, body.length);
          assert.strictEqual(path, uploadContentPath(id, 4));

          return request(server, "PATCH", path, {
            body: body.subarray(start, end),
            headers: { "x-carryall": "1" },
          }).pipe(
            Effect.tap(({ status }) =>
              Effect.sync(() => {
                assert.isBelow(status, 300);
              })
            ),
            Effect.asVoid,
            Effect.mapError((cause) => new TransferFailed({ cause })),
            Effect.provide(TestPlatform)
          );
        },
      }).pipe(Effect.provide(clientLayer(server.url)));

      const item = yield* resume;
      const again = yield* resume;
      assert.strictEqual(item.id, again.id);
      assert.strictEqual(item.versions[0].sha256, sha256(contents));
      assert.strictEqual(item.alias, "android-share");
      assert.isTrue(item.kept);
      assert.strictEqual(sends, 1);
      assert.lengthOf(
        (yield* server.api.items.list({ query: {} })).items ?? [],
        1
      );
    }).pipe(Effect.provide(TestPlatform))
);

it.effect(
  "refuses to resume into another worktree and rejects a corrupted source hash",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);

      const attempt = (job: Job) =>
        runTransfer({
          job,
          origin: server.url,
          started: () => Effect.die("unexpected reservation"),
          send: () => Effect.die("unexpected send"),
        }).pipe(Effect.provide(clientLayer(server.url)), Effect.flip);

      assert.strictEqual(
        (yield* attempt(share("http://localhost:9999")))._tag,
        "Refused"
      );

      const legacy = destination({
        origin: server.url,
        target: byAlias("notes"),
        kept: false,
      });

      assert.strictEqual(
        (yield* attempt({ ...share(server.url), options: legacy }))._tag,
        "Refused"
      );
      assert.strictEqual(
        (yield* attempt({ ...share(server.url), sha256: "broken" }))._tag,
        "SchemaError"
      );
    }).pipe(Effect.provide(TestPlatform))
);

it("defaults to a new item and rejects reserved or invalid aliases", () => {
  const origin = "http://127.0.0.1:8500";
  const decode = Schema.decodeUnknownSync(Destination);
  assert.deepStrictEqual(
    decode(shareOptions(origin, true, "", undefined, null)),
    { origin, kept: true, target: newItem }
  );

  for (const name of ["api", "a b", "UPPER", "-file", "a".repeat(64)]) {
    assert.isNull(shareOptions(origin, false, name, undefined, null));
  }
});

it.effect(
  "shows the winner of an alias race and binds approval to that item",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const origin = server.url;
      const alias = "field-notes";

      const options = shareOptions(origin, true, alias, undefined, null);
      assert.isNotNull(options);

      const winner = yield* put(server, {
        contents: "previous",
        fileName: "first.txt",
        target: newAlias(alias),
      });

      const job = yield* Schema.decodeEffect(Job)({
        ...share(origin),
        options,
      });

      const failure = yield* runTransfer({
        job,
        origin,
        started: () => Effect.die("unexpected reservation"),
        send: () => Effect.die("unexpected send"),
      }).pipe(Effect.provide(clientLayer(origin)), Effect.flip);

      assert.match(transferProblem(failure), /field-notes.*first\.txt.*v1/u);
      assert.isNull(shareOptions(origin, true, alias, winner, null));
      assert.isNull(shareOptions(origin, true, alias, undefined, winner.id));
      const approved = shareOptions(origin, true, alias, winner, winner.id);
      assert.isNotNull(approved);

      const edited = yield* Schema.decodeEffect(Job)({
        ...job,
        options: approved,
      });

      const saved = savedDestination(edited);
      assert.strictEqual(saved?.updateAlias, alias);
      const loading = { revision: null, items: [], problem: null };
      assert.strictEqual(
        aliasCheck(saved, alias, loading),
        "Checking this alias…"
      );
      assert.include(
        aliasCheck(saved, alias, { ...loading, problem: "offline" }) ?? "",
        "original item"
      );
      assert.isNull(aliasCheck(saved, alias, { ...loading, revision: 1 }));
      assert.isNull(aliasCheck(saved, "other", loading));
      assert.isTrue(saved?.kept);
      assert.deepStrictEqual(
        saved?.target,
        UploadTarget.members[1].make({ id: winner.id })
      );

      yield* server.api.items.update({
        params: { id: winner.id },
        payload: { alias: null },
      });

      const replacement = yield* put(server, {
        contents: "replacement",
        target: newAlias(alias),
      });

      assert.isNull(shareOptions(origin, true, alias, replacement, winner.id));
      assert.isNull(shareOptions(origin, true, "other", winner, winner.id));

      const updated = yield* runTransfer({
        job: edited,
        origin,
        started: () => Effect.void,
        send: ({ path, start, end }) =>
          request(server, "PATCH", path, {
            body: body.subarray(start, end),
            headers: { "x-carryall": "1" },
          }).pipe(
            Effect.asVoid,
            Effect.mapError((cause) => new TransferFailed({ cause })),
            Effect.provide(TestPlatform)
          ),
      }).pipe(Effect.provide(clientLayer(origin)));

      assert.strictEqual(updated.id, winner.id);
      assert.isTrue(updated.kept);
      assert.lengthOf(updated.versions, 2);

      const untouched = yield* server.api.items.get({
        params: { id: replacement.id },
      });

      assert.lengthOf(untouched.versions, 1);
    }).pipe(Effect.provide(TestPlatform))
);
