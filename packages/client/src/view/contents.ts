import type { ArchiveContents, ArchiveEntry } from "@carryall/contracts/domain";

export type ContentsRow =
  | {
      readonly depth: number;
      readonly entry: ArchiveEntry;
      readonly kind: "entry";
      readonly name: string;
      readonly open: boolean;
    }
  | {
      readonly count: number;
      readonly depth: number;
      readonly kind: "more";
      readonly path: string;
    };

const nameStart = (path: string): number => path.lastIndexOf("/") + 1;

export const openable = ({ folder, items }: ArchiveEntry): boolean =>
  folder && items > 0;

export const foldersIn = ({ entries }: ArchiveContents): readonly string[] =>
  entries.filter(openable).map(({ path }) => path);

export const contentsRows = (
  { entries, total }: ArchiveContents,
  open: ReadonlySet<string>
): readonly ContentsRow[] => {
  const inside = new Map<string, ArchiveEntry[]>();

  for (const entry of entries) {
    const parent = entry.path.slice(0, nameStart(entry.path));
    const siblings = inside.get(parent);

    if (siblings) {
      siblings.push(entry);
    } else {
      inside.set(parent, [entry]);
    }
  }

  const rowsIn = (
    parent: string,
    items: number,
    depth: number
  ): readonly ContentsRow[] => {
    const known = inside.get(parent) ?? [];

    const rows = known.flatMap((entry): readonly ContentsRow[] => {
      const isOpen = openable(entry) && open.has(entry.path);

      const row: ContentsRow = {
        depth,
        entry,
        kind: "entry",
        name: entry.path.slice(nameStart(entry.path)),
        open: isOpen,
      };

      return isOpen
        ? [row, ...rowsIn(`${entry.path}/`, entry.items, depth + 1)]
        : [row];
    });

    return known.length < items
      ? [
          ...rows,
          {
            count: items - known.length,
            depth,
            kind: "more",
            path: parent,
          },
        ]
      : rows;
  };

  return rowsIn("", total, 0);
};
