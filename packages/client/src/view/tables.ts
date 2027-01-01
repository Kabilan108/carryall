export interface Column {
  readonly name: string;
  readonly numeric: boolean;
}

export interface Table {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly string[])[];
  readonly total: number | null;
}

const mostRows = 1000;

const mostCells = 50_000;

const readRows = (text: string, separator: string): readonly string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  const endRow = () => {
    row.push(cell);
    cell = "";

    if (row.length > 1 || row[0] !== "") {
      rows.push(row);
    }

    row = [];
  };

  for (let at = 0; at < text.length; at += 1) {
    const character = text.charAt(at);

    if (quoted) {
      if (character !== '"') {
        cell += character;
      } else if (text.charAt(at + 1) === '"') {
        cell += '"';
        at += 1;
      } else {
        quoted = false;
      }
    } else if (character === '"' && cell === "") {
      quoted = true;
    } else if (character === separator) {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      endRow();
    } else {
      cell += character;
    }
  }

  endRow();

  return rows;
};

const isNumber = (cell: string): boolean =>
  cell.trim() !== "" && Number.isFinite(Number(cell));

export const readTable = (
  text: string,
  separator: string,
  complete: boolean
): Table | null => {
  if (text.includes("\0")) {
    return null;
  }

  const [head, ...body] = readRows(
    text.replace(/^\u{FEFF}/u, "").replaceAll(/\r\n?/gu, "\n"),
    separator
  );

  if (!head) {
    return null;
  }

  const rows = complete ? body : body.slice(0, -1);
  const first = rows.slice(0, mostRows);
  let width = head.length;

  for (const row of first) {
    width = Math.max(width, row.length);
  }

  if (width * (first.length + 1) > mostCells) {
    return null;
  }

  const shown = first.map((row) =>
    Array.from({ length: width }, (_, at) => row[at] ?? "")
  );

  const columns = Array.from({ length: width }, (_, at) => {
    const cells = shown.map((row) => row[at] ?? "");

    return {
      name: head[at] ?? "",
      numeric:
        cells.some(isNumber) &&
        cells.every((cell) => cell === "" || isNumber(cell)),
    };
  });

  return { columns, rows: shown, total: complete ? rows.length : null };
};
