import { assert, describe, it } from "@effect/vitest";

import { Sha256 } from "./domain.ts";
import { filePath } from "./routes.ts";

describe("filePath", () => {
  it("escapes names that would change the path", () => {
    const sha256 = Sha256.make("a".repeat(64));

    assert.strictEqual(
      filePath(sha256, "a/b c.txt"),
      "/f/aaaaaaaaaaaaaaaa/a%2Fb%20c.txt"
    );
  });
});
