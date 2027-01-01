import { assert, describe, it } from "@effect/vitest";

import { readTable } from "./tables.ts";

describe("tables", () => {
  it("read quotes, separators and line breaks inside cells", () => {
    const table = readTable(
      '\u{FEFF}name,note\r\n"Screws, M4","say ""hi"""\r\n"two\nlines",5"\r\n',
      ",",
      true
    );

    assert.deepStrictEqual(table, {
      columns: [
        { name: "name", numeric: false },
        { name: "note", numeric: false },
      ],
      rows: [
        ["Screws, M4", 'say "hi"'],
        ["two\nlines", '5"'],
      ],
      total: 2,
    });
  });

  it("fill short rows and mark number columns", () => {
    const table = readTable("run\tloss\n1\t0.5\n2\n3\t1e-4\textra", "\t", true);

    assert.deepStrictEqual(table?.columns, [
      { name: "run", numeric: true },
      { name: "loss", numeric: true },
      { name: "", numeric: false },
    ]);

    assert.deepStrictEqual(table?.rows[1], ["2", "", ""]);
  });

  it("leave out a last row that was cut off, and the count", () => {
    const table = readTable("a,b\n1,2\n3,4", ",", false);

    assert.deepStrictEqual(table?.rows, [["1", "2"]]);
    assert.isNull(table?.total);
  });

  it("show the first thousand rows and count the rest", () => {
    const table = readTable(`a\n${"1\n".repeat(1500)}`, ",", true);

    assert.deepStrictEqual([table?.rows.length, table?.total], [1000, 1500]);
  });

  it("give up when one wide row would fill the page with empty cells", () => {
    const text = `a\n${"1\n".repeat(900)}${",".repeat(5000)}\n`;

    assert.isNull(readTable(text, ",", true));
  });

  it("refuse files that are not text", () => {
    assert.isNull(readTable("a,b\n\0,1", ",", true));
    assert.isNull(readTable("", ",", true));
  });
});
