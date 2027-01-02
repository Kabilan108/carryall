import type { App } from "@carryall/client/state/app";
import {
  contentsRows,
  foldersIn,
  openable,
} from "@carryall/client/view/contents";
import type { ContentsRow } from "@carryall/client/view/contents";
import { plural } from "@carryall/client/view/days";
import type { Entry } from "@carryall/client/view/listing";
import { sizeLabel } from "@carryall/client/view/sizes";
import type { ArchiveContents } from "@carryall/contracts/domain";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  File,
  FileArchive,
  Folder,
  FolderOpen,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";

import { Action, Loading, Unavailable } from "./preview-controls.tsx";
import { fonts, useTheme } from "./theme.ts";

const Row = ({
  row,
  toggle,
}: {
  readonly row: ContentsRow;
  readonly toggle: (path: string) => void;
}): ReactNode => {
  const theme = useTheme();
  const indent = { paddingLeft: 12 + Math.min(row.depth, 8) * 12 };

  if (row.kind === "more") {
    return (
      <Text style={[styles.note, indent, { color: theme.dim }]}>
        and {row.count} more
      </Text>
    );
  }

  const { name, entry, open } = row;
  const FolderIcon = open ? FolderOpen : Folder;
  const Icon = entry.folder ? FolderIcon : File;
  const Arrow = open ? ChevronDown : ChevronRight;

  const details = (
    <>
      <Icon color={theme.dim} size={18} />
      <Text
        ellipsizeMode="middle"
        numberOfLines={1}
        style={[styles.name, { color: theme.ink }]}
      >
        {name}
      </Text>
      <Text style={[styles.note, { color: theme.dim }]}>
        {sizeLabel(entry.size)}
      </Text>
    </>
  );

  return openable(entry) ? (
    <Pressable
      accessibilityLabel={`Folder ${name}, ${plural(entry.items, "item")}`}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      android_ripple={{ color: theme.line }}
      onPress={() => {
        toggle(entry.path);
      }}
      style={[styles.row, indent]}
    >
      <Arrow color={theme.dim} size={16} />
      {details}
    </Pressable>
  ) : (
    <View style={[styles.row, indent]}>
      <View style={{ width: 16 }} />
      {details}
    </View>
  );
};

const closed: ReadonlySet<string> = new Set();

const Listing = ({
  contents,
}: {
  readonly contents: ArchiveContents;
}): ReactNode => {
  const theme = useTheme();
  const [open, setOpen] = useState(closed);
  const [all, setAll] = useState(false);
  const folders = useMemo(() => foldersIn(contents), [contents]);
  const rows = useMemo(() => contentsRows(contents, open), [contents, open]);
  const long = contents.total >= 10;
  const short = long && !all;

  const toggle = (path: string) => {
    const next = new Set(open);

    if (!next.delete(path)) {
      next.add(path);
    }

    setOpen(next);
    setAll(true);
  };

  return (
    <>
      <View style={[styles.header, { borderColor: theme.line }]}>
        <Text style={[styles.note, { flex: 1, color: theme.dim }]}>
          {plural(contents.total, "item")}
        </Text>
        {long && all && (
          <Action
            label="Show fewer"
            onPress={() => {
              setOpen(closed);
              setAll(false);
            }}
          />
        )}
        {folders.length > 0 && (
          <Action
            label={open.size > 0 ? "Close all folders" : "Open all folders"}
            icon={open.size > 0 ? ChevronsDownUp : ChevronsUpDown}
            onPress={() => {
              setOpen(open.size > 0 ? closed : new Set(folders));
              setAll(true);
            }}
          />
        )}
      </View>
      <FlatList
        data={short ? rows.slice(0, 7) : rows}
        keyExtractor={(row) =>
          row.kind === "more" ? `${row.path}/` : row.entry.path
        }
        nestedScrollEnabled
        renderItem={({ item }) => <Row row={item} toggle={toggle} />}
        windowSize={5}
      />
      {short && (
        <Action
          label={`Show all ${contents.total}`}
          onPress={() => {
            setAll(true);
          }}
        />
      )}
    </>
  );
};

export const Archive = ({
  app,
  entry: { item, version },
}: {
  readonly app: App;
  readonly entry: Entry;
}): ReactNode => {
  const atom = app.contentsOf({ id: item.id, number: version.number });
  const result = useAtomValue(atom);
  const retry = useAtomRefresh(atom);

  if (result.waiting || AsyncResult.isInitial(result)) {
    return <Loading />;
  }

  return AsyncResult.isSuccess(result) ? (
    <Listing contents={result.value} />
  ) : (
    <Unavailable
      icon={version.folder ? Folder : FileArchive}
      message="Couldn’t read the contents."
      retry={retry}
    />
  );
};

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 12,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 12,
    minHeight: 48,
    gap: 8,
  },
  name: { fontFamily: fonts.medium, fontSize: 15, flex: 1 },
  note: { fontFamily: fonts.regular, fontSize: 14, paddingVertical: 8 },
});
