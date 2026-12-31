import { assert, describe, it } from "@effect/vitest";

import { Alias, ItemId, Sha256 } from "./domain.ts";
import { filePath, newestPath } from "./routes.ts";

describe("filePath", () => {
  it("escapes names that would change the path", () => {
    const sha256 = Sha256.make("a".repeat(64));

    assert.strictEqual(
      filePath(sha256, "a/b c.txt"),
      "/f/aaaaaaaaaaaaaaaa/a%2Fb%20c.txt"
    );
  });
});

describe("newestPath", () => {
  it("uses the alias when there is one and the item otherwise", () => {
    const id = ItemId.make("abc");

    assert.strictEqual(newestPath({ alias: null, id }), "/i/abc/latest");

    assert.strictEqual(
      newestPath({ alias: Alias.make("koma"), id }),
      "/koma/latest"
    );
  });
});
