import { assert, describe, it } from "@effect/vitest";

import { inOrder, readOrder, swapMachines } from "../src/machine-order-list.ts";

const tabs = (...names: readonly string[]) =>
  [null, ...names].map((from) => ({ from }));

const names = (order: readonly string[], ...present: readonly string[]) =>
  inOrder(tabs(...present), order).map(({ from }) => from);

describe("machine order", () => {
  it("starts empty and keeps the tabs as they come", () => {
    assert.deepStrictEqual(readOrder(null), []);
    assert.deepStrictEqual(names([], "arrakis", "caladan"), [
      null,
      "arrakis",
      "caladan",
    ]);
  });

  it.each(["", "{", "{}", "[1]"])(
    "ignores an unreadable order: %s",
    (saved) => {
      assert.deepStrictEqual(readOrder(saved), []);
    }
  );

  it("reads back saved names", () => {
    const order = ["Someone’s “Phone”, 9", "arrakis\n2"];
    assert.deepStrictEqual(readOrder(JSON.stringify(order)), order);
  });

  it("keeps All first, even beside a machine with that name", () => {
    assert.deepStrictEqual(names(["caladan", "All"], "All", "caladan"), [
      null,
      "caladan",
      "All",
    ]);
  });

  it("puts new machines after the ordered ones", () => {
    assert.deepStrictEqual(
      names(["ix", "caladan"], "arrakis", "caladan", "giedi", "ix"),
      [null, "ix", "caladan", "arrakis", "giedi"]
    );
  });

  it("saves every shown machine on the first move", () => {
    assert.deepStrictEqual(
      swapMachines([], ["arrakis", "caladan", "ix"], "ix", "caladan"),
      ["arrakis", "ix", "caladan"]
    );
  });

  it("moves past absent machines and leaves them in place", () => {
    const order = swapMachines(
      ["arrakis", "giedi", "caladan"],
      ["arrakis", "caladan", "ix"],
      "caladan",
      "arrakis"
    );

    assert.deepStrictEqual(order, ["caladan", "giedi", "arrakis", "ix"]);
    assert.deepStrictEqual(names(order, "arrakis", "caladan", "giedi", "ix"), [
      null,
      "caladan",
      "giedi",
      "arrakis",
      "ix",
    ]);
  });
});
