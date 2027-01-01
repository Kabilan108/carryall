import { plural } from "@carryall/client/view/days";
import type { Table } from "@carryall/client/view/tables";
import type { ReactNode } from "react";
import { useMemo } from "react";
import {
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { fonts, useTheme } from "./theme.ts";

const mostEagerCells = 200;

export const TableView = ({
  table: { columns, rows, total },
  inline = false,
}: {
  readonly table: Table;
  readonly inline?: boolean;
}): ReactNode => {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const whole = inline && (rows.length + 1) * columns.length <= mostEagerCells;

  const widths = useMemo(
    () =>
      columns.map(({ name }, at) => {
        let longest = name.length;

        for (const row of rows) {
          longest = Math.max(longest, row[at]?.length ?? 0);
        }

        return Math.min(320, Math.max(76, longest * 9 + 24)) * fontScale;
      }),
    [columns, fontScale, rows]
  );

  const line = (cells: readonly string[], head: boolean, key: number) => (
    <View
      key={key}
      style={[
        styles.row,
        { borderColor: theme.line },
        head && { backgroundColor: theme.raise },
      ]}
    >
      {columns.map(({ name, numeric }, at) => (
        <Text
          key={`${at} ${name}`}
          style={[
            styles.cell,
            {
              width: widths[at],
              fontFamily: head ? fonts.bold : fonts.regular,
              color: theme.ink,
              textAlign: numeric ? "right" : "left",
            },
          ]}
        >
          {cells[at]}
        </Text>
      ))}
    </View>
  );

  const header = line(
    columns.map(({ name }) => name),
    true,
    -1
  );

  return (
    <>
      <ScrollView
        horizontal
        nestedScrollEnabled
        style={inline && !whole && styles.window}
      >
        {whole ? (
          <View>
            {header}
            {rows.map((row, index) => line(row, false, index))}
          </View>
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(_, index) => String(index)}
            ListHeaderComponent={header}
            nestedScrollEnabled
            renderItem={({ item, index }) => line(item, false, index)}
            stickyHeaderIndices={[0]}
            windowSize={4}
          />
        )}
      </ScrollView>
      {rows.length !== total && (
        <Text style={[styles.note, { color: theme.dim }]}>
          Showing the first {plural(rows.length, "row")}. Download the file to
          see the rest.
        </Text>
      )}
    </>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  cell: { fontSize: 15, paddingHorizontal: 10, paddingVertical: 8 },
  window: { height: 240 },
  note: { fontFamily: fonts.regular, fontSize: 14, padding: 10 },
});
