import type { App } from "@carryall/client/state/app";
import { timeAgo } from "@carryall/client/view/days";
import { keepNote } from "@carryall/client/view/expiry";
import { linksOf, newestFirst, senderNames } from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Check, Copy } from "lucide-react-native";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import { linkAddress } from "./drawer-behavior.ts";
import { fonts, useTheme } from "./theme.ts";

interface DetailsProps {
  readonly app: App;
  readonly entry: Entry;
}

const Versions = ({ app, entry: { item, version } }: DetailsProps) => {
  const select = useAtomSet(app.selection);
  const now = useAtomValue(app.now);
  const c = useTheme();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.versions}
      style={styles.bleed}
    >
      {newestFirst(item).map((each) => {
        const selected = each.number === version.number;

        return (
          <Pressable
            key={each.number}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            android_ripple={{ color: c.line }}
            style={[
              styles.chip,
              {
                backgroundColor: selected ? c.raise : c.panel,
                borderColor: selected ? c.dim : c.line,
              },
            ]}
            onPress={() => {
              select({ id: item.id, version: each.number });
            }}
          >
            <View style={styles.row}>
              <Text style={[styles.label, { color: c.ink }]}>
                Version {each.number}
              </Text>
              {selected && <Check size={16} color={c.ink} />}
            </View>
            <Text style={[styles.note, { color: c.dim }]}>
              {timeAgo(app.place, each.createdAt, now)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
};

export const Details = ({ app, entry }: DetailsProps) => {
  const { item, version } = entry;
  const c = useTheme();
  const now = useAtomValue(app.now);
  const keep = useAtomSet(app.setKept);
  const copy = useAtomSet(app.copyLink);
  const note = keepNote(app.place, item, version, now);

  const metadata = [
    ["From", version.from],
    ["Added by", senderNames[version.addedBy]],
    ["Added", timeAgo(app.place, version.createdAt, now)],
  ];

  return (
    <>
      <View style={[styles.row, styles.metadata]}>
        {metadata.map(([key, value]) => (
          <View accessible key={key} style={styles.flex}>
            <Text style={[styles.note, { color: c.dim }]}>{key}</Text>
            <Text style={[styles.label, { color: c.ink }]}>{value}</Text>
          </View>
        ))}
      </View>
      {item.versions.length > 1 && <Versions app={app} entry={entry} />}
      <View style={styles.links}>
        {item.kind === "link" && linkAddress(item) === null ? (
          <Text style={[styles.label, { color: c.red }]}>Invalid web link</Text>
        ) : (
          linksOf(item, version, app.origin).map(({ label, text, url }) => (
            <Pressable
              accessibilityLabel={
                label === null ? `Copy link, ${text}` : `Copy link, ${label}`
              }
              accessibilityRole="button"
              android_ripple={{ color: c.line }}
              key={url}
              style={[styles.row, styles.link, { backgroundColor: c.raise }]}
              onPress={() => {
                copy(url);
              }}
            >
              <View style={styles.flex}>
                <Text style={[styles.note, { color: c.dim }]}>
                  {label ?? "Copy link"}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.label, { color: c.ink }]}
                >
                  {text}
                </Text>
              </View>
              <Copy color={c.dim} size={18} />
            </Pressable>
          ))
        )}
      </View>
      {version.folder && (
        <Text style={[styles.note, { color: c.dim }]}>
          Downloads as a .tar.zst archive.
        </Text>
      )}
      <View style={[styles.row, styles.keep]}>
        <View style={styles.flex}>
          <Text style={[styles.label, { color: c.ink }]}>Keep</Text>
          <Text style={[styles.note, { color: c.dim }]}>{note}</Text>
        </View>
        <Switch
          accessibilityLabel={
            item.versions.length > 1 ? "Keep all versions" : "Keep"
          }
          onValueChange={(kept) => {
            keep({ id: item.id, kept });
          }}
          value={item.kept}
          trackColor={{ true: c.track, false: c.line }}
          thumbColor={c.ink}
          style={styles.switch}
        />
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -16 },
  chip: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    overflow: "hidden",
  },
  flex: { flex: 1 },
  keep: { minHeight: 48 },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  link: { minHeight: 56, paddingHorizontal: 14, paddingVertical: 10 },
  links: {
    borderRadius: 14,
    overflow: "hidden",
    gap: StyleSheet.hairlineWidth,
  },
  metadata: { alignItems: "flex-start" },
  note: { fontFamily: fonts.regular, fontSize: 14 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  switch: { minHeight: 48 },
  versions: { gap: 8, paddingHorizontal: 16 },
});
