import { assert, it } from "@effect/vitest";

import { swipeStep } from "../src/machine-swipe.ts";

it("moves one machine per horizontal pull or flick and ignores vertical or reversed swipes", () => {
  assert.strictEqual(swipeStep(-180, 11, 0), 1);
  assert.strictEqual(swipeStep(72, 10, 0), -1);
  assert.strictEqual(swipeStep(-32, 8, -710), 1);
  assert.strictEqual(swipeStep(37, 2, 690), -1);
  assert.strictEqual(swipeStep(-36, 8, 0), 0);
  assert.strictEqual(swipeStep(10, 0, 900), 0);
  assert.strictEqual(swipeStep(90, 130, 900), 0);
  assert.strictEqual(swipeStep(-120, 15, 920), 0);
});
