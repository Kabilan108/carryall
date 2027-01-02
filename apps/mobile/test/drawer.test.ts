import { Item } from "@carryall/contracts/domain";
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";

import {
  TestPlatform,
  alias,
  eventually,
  put,
  startServer,
  temporaryFolder,
} from "../../server/test/harness.ts";
import {
  afterPull,
  closingTime,
  deletePrompt,
  drawerPreview,
  linkAddress,
  resist,
  slack,
} from "../src/drawer-behavior.ts";
import { mobileApp } from "../src/platform.ts";

const pull = (expanded: boolean, distance: number, velocity: number) =>
  afterPull(expanded, distance, velocity, 280);

it("opens details on a pull or flick up and closes one step at a time on the way down", () => {
  assert.strictEqual(pull(false, -60, 0), "expand");
  assert.strictEqual(pull(false, -14, -760), "expand");
  assert.strictEqual(pull(false, 12, 160), "preview");
  assert.strictEqual(pull(false, 80, 0), "dismiss");
  assert.strictEqual(pull(false, 16, 820), "dismiss");

  assert.strictEqual(pull(true, 35, 0), "expand");
  assert.strictEqual(pull(true, 80, 0), "preview");
  assert.strictEqual(pull(true, 16, 820), "preview");
  assert.strictEqual(pull(true, 300, 0), "preview");
  assert.strictEqual(pull(true, 300, 820), "dismiss");
  assert.strictEqual(pull(true, 360, 0), "dismiss");
});

it("does not count unfinished drawer motion against a new drag", () => {
  assert.strictEqual(afterPull(false, 140, -150, 280, -28), "preview");
  assert.strictEqual(afterPull(true, 112, -200, 280, -56), "expand");
  assert.strictEqual(afterPull(false, -80, 0, 280, 35), "preview");
  assert.strictEqual(afterPull(false, 140, 160, 280, 90), "dismiss");
});

it("cancels a pull when the finger flicks back", () => {
  assert.strictEqual(afterPull(false, 200, -900, 280), "preview");
  assert.strictEqual(afterPull(false, -200, 900, 280), "preview");
  assert.strictEqual(afterPull(true, 400, -900, 280), "expand");
});

it("leaves at the speed of the finger within bounds", () => {
  assert.strictEqual(closingTime(600, 0), 220);
  assert.strictEqual(closingTime(600, 500), 220);
  assert.strictEqual(closingTime(400, 6000), 150);
  assert.strictEqual(closingTime(50, 6000), 90);
});

it("follows the finger down and resists it past the top", () => {
  assert.strictEqual(resist(120), 120);
  assert.strictEqual(resist(0), 0);
  assert.isBelow(resist(-40), 0);
  assert.isAbove(resist(-40), -40);
  assert.isBelow(resist(-400), resist(-40));
  assert.isAbove(resist(-4000), -slack);
});

it.effect("reserves space only for previews of the selected version", () =>
  Effect.gen(function* test() {
    const server = yield* startServer(yield* temporaryFolder);
    const target = alias("builds");
    yield* put(server, { target, fileName: "changes.md", contents: "Notes" });
    yield* put(server, { target, fileName: "source.zip", contents: "Archive" });

    const item = yield* put(server, {
      target,
      fileName: "garden-release.apk",
      contents: "Build",
      mediaType: "application/vnd.android.package-archive",
    });

    assert.sameDeepMembers(
      item.versions.map((version) => [
        version.fileName,
        drawerPreview({ item, version }),
      ]),
      [
        ["changes.md", "text"],
        ["garden-release.apk", "none"],
        ["source.zip", "archive"],
      ]
    );
  }).pipe(Effect.provide(TestPlatform))
);

it.effect("only hands web addresses on link items to Android", () =>
  Effect.gen(function* test() {
    const server = yield* startServer(yield* temporaryFolder);
    const url = "https://example.org/a?b=2#top";

    const link = yield* server.api.items.addLink({
      payload: { addedBy: "you", kept: false, url },
    });

    assert.strictEqual(linkAddress(link), url);
    const { ...fields } = link;
    const local = "http://sietch:8080/demo";
    assert.strictEqual(linkAddress(new Item({ ...fields, url: local })), local);
    assert.isNull(linkAddress(new Item({ ...fields, kind: "file" })));
    const ipv6 = "http://[::1]:8000/share";
    assert.strictEqual(linkAddress(new Item({ ...fields, url: ipv6 })), ipv6);

    for (const unsafe of [
      null,
      "intent://example.org",
      "file:///tmp/a",
      "https://",
      "https:///demo",
      "http://a b",
      "https://example.org/\u0000",
      "https://one.example\\@two.example",
      "https://:80",
      "https://user:pass@",
      "https://[::1",
      "https://example.org:99999",
      "http://sietch:0/demo",
    ]) {
      assert.isNull(linkAddress(new Item({ ...fields, url: unsafe })));
    }
  }).pipe(Effect.provide(TestPlatform))
);

it.effect(
  "deletes only the version named in the prompt after another upload",
  () =>
    Effect.gen(function* test() {
      const server = yield* startServer(yield* temporaryFolder);
      const app = mobileApp(server.url);
      const registry = yield* AtomRegistry.AtomRegistry;
      const target = alias("sketch");

      const { id } = yield* put(server, {
        target,
        fileName: "pencil.txt",
        contents: "one",
      });

      yield* put(server, { target, fileName: "ink.txt", contents: "two" });

      registry.set(app.retry, undefined);
      registry.set(app.selection, { id, version: 1 });

      const entry = yield* eventually(
        Effect.sync(() => registry.get(app.selected)),
        (selected) => selected !== null
      );

      assert.isNotNull(entry);

      const prompt = deletePrompt(entry);
      assert.include(prompt.title, "version 1");
      assert.include(prompt.message, "pencil.txt");
      assert.include(prompt.message, "sketch");

      yield* put(server, { target, fileName: "colour.txt", contents: "three" });
      registry.set(app.selection, { id, version: null });
      registry.set(app.remove, prompt.removal);
      yield* eventually(
        Effect.sync(() => registry.get(app.notice)),
        (notice) => notice !== null
      );
      const current = yield* server.api.items.get({ params: { id } });
      assert.sameMembers(
        current.versions.map(({ number }) => number),
        [2, 3]
      );
    }).pipe(Effect.provide([TestPlatform, AtomRegistry.layer]))
);
