import { ArchiveContents } from "@carryall/contracts/domain";
import { assert, describe, it } from "@effect/vitest";

import { contentsRows, foldersIn } from "./contents.ts";
import { fileIconOf } from "./file-icons.ts";

const contents = new ArchiveContents({
  entries: [
    { folder: true, items: 2, path: "drawings", size: 9 },
    { folder: true, items: 0, path: "empty", size: 0 },
    { folder: false, items: 0, path: "README.md", size: 1 },
    { folder: true, items: 3, path: "drawings/brackets", size: 8 },
    { folder: false, items: 0, path: "drawings/gear.stl", size: 1 },
    { folder: false, items: 0, path: "drawings/brackets/a.jpg", size: 2 },
  ],
  total: 4,
});

const shown = (...open: readonly string[]) =>
  contentsRows(contents, new Set(open)).map((row) =>
    row.kind === "more"
      ? `${row.depth} +${row.count}`
      : `${row.depth} ${row.name}`
  );

describe("archive contents", () => {
  it("start closed, and say when the list was cut short", () => {
    assert.deepStrictEqual(shown(), [
      "0 drawings",
      "0 empty",
      "0 README.md",
      "0 +1",
    ]);
  });

  it("open in place, each folder under its own row", () => {
    assert.deepStrictEqual(shown("drawings", "drawings/brackets"), [
      "0 drawings",
      "1 brackets",
      "2 a.jpg",
      "2 +2",
      "1 gear.stl",
      "0 empty",
      "0 README.md",
      "0 +1",
    ]);
  });

  it("keep a folder hidden while the one around it is closed", () => {
    assert.deepStrictEqual(shown("drawings/brackets"), shown());
  });

  it("only offer to open folders with something in them", () => {
    assert.deepStrictEqual(foldersIn(contents), [
      "drawings",
      "drawings/brackets",
    ]);
  });

  it("pick icons by name", () => {
    assert.deepStrictEqual(
      ["a.JPG", "b.csv", "c.tar.zst", "main.cpp", "LICENSE"].map(fileIconOf),
      ["image", "table", "archive", "c", "file"]
    );
  });
});
