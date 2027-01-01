import type { App } from "@carryall/client/state/app";
import { plural } from "@carryall/client/view/days";
import type { FileType } from "@carryall/client/view/files";
import {
  nameOf,
  thumbnailOf,
  typeOf,
  versionAndSize,
} from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { hasSheet, sheetText } from "@carryall/client/view/sheets";
import type { DeviceKind, Version } from "@carryall/contracts/domain";
import {
  useAtom,
  useAtomMount,
  useAtomSet,
  useAtomValue,
} from "@effect/atom-react";
import { Array } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Image } from "expo-image";
import type { LucideIcon } from "lucide-react-native";
import {
  Box,
  Disc3,
  File,
  FileArchive,
  FileText,
  Film,
  Folder,
  Globe,
  Image as ImageIcon,
  Laptop,
  Mic,
  MonitorSmartphone,
  NotebookText,
  PcCase,
  Plus,
  Server,
  Smartphone,
  Tablet,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fonts, useTheme } from "./theme.ts";

const fileIcons: Readonly<Record<FileType, LucideIcon>> = {
  android: Smartphone,
  archive: FileArchive,
  audio: Mic,
  disk: Disc3,
  file: File,
  folder: Folder,
  image: ImageIcon,
  link: Globe,
  model: Box,
  pdf: NotebookText,
  text: FileText,
  video: Film,
};

const devices: Readonly<Record<DeviceKind, LucideIcon>> = {
  desktop: PcCase,
  laptop: Laptop,
  phone: Smartphone,
  server: Server,
  tablet: Tablet,
};

const Sheet = ({
  app,
  version,
}: {
  readonly app: App;
  readonly version: Version;
}): ReactNode => {
  const theme = useTheme();
  const value = useAtomValue(app.firstLines(version));
  const text = sheetText(AsyncResult.getOrElse(value, () => ""));

  return text === null ? (
    <FileText color={theme.dim} size={34} strokeWidth={1.25} />
  ) : (
    <Text allowFontScaling={false} numberOfLines={10} style={styles.sheet}>
      {text}
    </Text>
  );
};

interface TileProps {
  readonly app: App;
  readonly entry: Entry;
}

const Picture = ({ app, entry: { item, version } }: TileProps): ReactNode => {
  const theme = useTheme();
  const [broken, setBroken] = useState<string | null>(null);
  const path = thumbnailOf(item, version);
  const type = typeOf(item, version);

  if (hasSheet(item, version)) {
    return <Sheet app={app} version={version} />;
  }

  if (path === null || path === broken) {
    const Icon = fileIcons[type];

    return <Icon color={theme.dim} size={34} strokeWidth={1.25} />;
  }

  return (
    <Image
      contentFit="cover"
      contentPosition={type === "pdf" || type === "text" ? "top" : "center"}
      onError={() => {
        setBroken(path);
      }}
      recyclingKey={path}
      source={app.origin + path}
      style={StyleSheet.absoluteFill}
    />
  );
};

const Tile = ({
  app,
  entry,
  width,
}: TileProps & { readonly width: number }): ReactNode => {
  const theme = useTheme();
  const { item, version } = entry;
  const name = nameOf(item, version);
  const kind = useAtomValue(app.deviceKinds)[version.from];
  const Device = kind ? devices[kind] : MonitorSmartphone;
  const picked = useAtomValue(app.selection, ({ id }) => id === item.id);
  const select = useAtomSet(app.selection);

  return (
    <Pressable
      accessibilityLabel={`${name}, ${version.from}`}
      accessibilityRole="button"
      accessibilityState={{ selected: picked }}
      onPress={() => {
        select({ id: picked ? null : item.id, version: null });
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1, width })}
    >
      <View
        style={[
          styles.picture,
          { backgroundColor: theme.well },
          picked && {
            outlineColor: theme.amber,
            outlineWidth: 2,
            outlineOffset: 2,
          },
        ]}
      >
        <Picture app={app} entry={entry} />
      </View>
      <Text
        ellipsizeMode="middle"
        numberOfLines={1}
        style={[styles.name, { color: theme.ink }]}
      >
        {name}
      </Text>
      <View style={styles.source}>
        <Device color={theme.dim} size={14} strokeWidth={1.75} />
        <Text numberOfLines={1} style={[styles.note, { color: theme.dim }]}>
          {version.from}
        </Text>
      </View>
    </Pressable>
  );
};

const gutter = 16;

const gap = 10;

const Grid = ({ app }: { readonly app: App }): ReactNode => {
  const theme = useTheme();
  const { left, right } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { groups, filters } = useAtomValue(app.contents);
  const available = width - left - right - 2 * gutter;
  const columns = Math.max(2, Math.round((available + gap) / 118));
  const tileWidth = (available - gap * (columns - 1)) / columns;

  const sections = useMemo(
    () =>
      groups.map(({ day, entries, name }) => ({
        data: Array.chunksOf(entries, columns),
        key: String(day),
        name,
      })),
    [groups, columns]
  );

  return (
    <SectionList<Array.NonEmptyReadonlyArray<Entry>, { readonly name: string }>
      contentContainerStyle={styles.list}
      key={filters.kept ? "kept" : "recent"}
      keyExtractor={(row) => row[0].item.id}
      renderItem={({ item }) => (
        <View style={styles.row}>
          {item.map((entry) => (
            <Tile
              app={app}
              entry={entry}
              key={entry.item.id}
              width={tileWidth}
            />
          ))}
        </View>
      )}
      renderSectionHeader={({ section }) => (
        <Text
          accessibilityRole="header"
          style={[
            styles.day,
            { backgroundColor: theme.page, color: theme.ink },
          ]}
        >
          {section.name}
        </Text>
      )}
      sections={sections}
      stickySectionHeadersEnabled
      windowSize={5}
    />
  );
};

const Footer = ({ app, onAdd }: GalleryProps): ReactNode => {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  const device = AsyncResult.getOrElse(useAtomValue(app.device), () => null);
  const selected = useAtomValue(app.selected);
  const { total } = useAtomValue(app.contents);
  const { revision } = useAtomValue(app.listing);

  return (
    <View
      style={[
        styles.footer,
        {
          backgroundColor: theme.panel,
          borderColor: theme.line,
          paddingBottom: bottom + 10,
        },
      ]}
    >
      <View style={styles.flex}>
        <Text
          ellipsizeMode="middle"
          numberOfLines={1}
          style={[styles.label, { color: theme.ink }]}
        >
          {selected ? nameOf(selected.item, selected.version) : device}
        </Text>
        {revision !== null && (
          <Text numberOfLines={1} style={[styles.note, { color: theme.dim }]}>
            {selected
              ? versionAndSize(selected.item, selected.version)
              : plural(total, "file")}
          </Text>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        android_ripple={{ color: "#0002" }}
        onPress={onAdd}
        style={[styles.add, { backgroundColor: theme.amber }]}
      >
        <Plus color={theme.onAmber} size={22} />
        <Text style={[styles.label, { color: theme.onAmber }]}>Add files</Text>
      </Pressable>
    </View>
  );
};

interface GalleryProps {
  readonly app: App;
  readonly onAdd: () => void;
}

export const Gallery = ({ app, onAdd }: GalleryProps): ReactNode => {
  const theme = useTheme();
  const { top, left, right } = useSafeAreaInsets();
  const { problem, revision } = useAtomValue(app.listing);
  const { total } = useAtomValue(app.contents);
  const notice = useAtomValue(app.notice);
  const retry = useAtomSet(app.retry);
  const [kept, openPlace] = useAtom(app.openPlace);
  const setActive = useAtomSet(app.active);
  useAtomMount(app.polling);
  useAtomMount(app.noticeExpiry);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setActive(state === "active");
    });

    setActive(AppState.currentState === "active");

    return () => {
      subscription.remove();
      setActive(false);
    };
  }, [setActive]);

  return (
    <View
      style={[
        styles.flex,
        {
          paddingTop: top,
          paddingLeft: left,
          paddingRight: right,
          backgroundColor: theme.page,
        },
      ]}
    >
      <View style={styles.header}>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[styles.title, { color: theme.ink }]}
        >
          Carryall
        </Text>
        {[false, true].map((place) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: place === kept }}
            android_ripple={{ color: theme.line }}
            key={String(place)}
            onPress={() => {
              openPlace(place);
            }}
            style={[
              styles.tab,
              place === kept && { backgroundColor: theme.raise },
            ]}
          >
            <Text
              style={[
                styles.label,
                { color: place === kept ? theme.ink : theme.dim },
              ]}
            >
              {place ? "Kept" : "Recent"}
            </Text>
          </Pressable>
        ))}
      </View>
      {notice && (
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={2}
          style={[
            styles.message,
            { color: notice.tone === "problem" ? theme.red : theme.ink },
          ]}
        >
          {notice.text}
        </Text>
      )}
      {problem !== null && (
        <View style={[styles.trouble, { backgroundColor: theme.raise }]}>
          <View style={styles.flex} accessibilityLiveRegion="polite">
            <Text style={[styles.label, { color: theme.red }]}>{problem}</Text>
            <Text style={[styles.note, { color: theme.dim }]}>
              {revision === null
                ? "Trying again every few seconds."
                : "The list may be out of date."}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              retry();
            }}
            style={styles.tab}
          >
            <Text style={[styles.label, { color: theme.ink }]}>Try now</Text>
          </Pressable>
        </View>
      )}
      {total > 0 ? (
        <Grid app={app} />
      ) : (
        <View style={styles.empty}>
          {revision === null && problem === null && (
            <ActivityIndicator
              accessibilityLabel="Loading files"
              color={theme.amber}
            />
          )}
          {revision !== null && (
            <Text style={[styles.label, { color: theme.dim }]}>
              {kept ? "No kept files" : "No recent files"}
            </Text>
          )}
        </View>
      )}
      <Footer app={app} onAdd={onAdd} />
    </View>
  );
};

const styles = StyleSheet.create({
  add: {
    alignItems: "center",
    borderRadius: 14,
    flexDirection: "row",
    gap: 7,
    minHeight: 52,
    overflow: "hidden",
    paddingHorizontal: 20,
  },
  day: { fontFamily: fonts.bold, fontSize: 16, paddingVertical: 12 },
  empty: { alignItems: "center", flex: 1, justifyContent: "center" },
  flex: { flex: 1 },
  footer: {
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: gutter,
    paddingTop: 10,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 2,
    paddingHorizontal: gutter,
    paddingVertical: 8,
  },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  list: { paddingBottom: 12, paddingHorizontal: gutter },
  message: {
    fontFamily: fonts.medium,
    fontSize: 15,
    paddingBottom: 8,
    paddingHorizontal: gutter,
  },
  name: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  note: {
    flexShrink: 1,
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  picture: {
    alignItems: "center",
    aspectRatio: 1.38,
    borderRadius: 8,
    justifyContent: "center",
    marginBottom: 6,
    overflow: "hidden",
  },
  row: { flexDirection: "row", gap, paddingBottom: 14 },
  sheet: {
    backgroundColor: "#fff",
    color: "#15191c",
    fontFamily: fonts.regular,
    fontSize: 7,
    height: "100%",
    lineHeight: 9,
    padding: 7,
    top: "10%",
    width: "75%",
  },
  source: { alignItems: "center", flexDirection: "row", gap: 5 },
  tab: {
    borderRadius: 9,
    justifyContent: "center",
    minHeight: 48,
    overflow: "hidden",
    paddingHorizontal: 13,
  },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 26, letterSpacing: -0.6 },
  trouble: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    gap: 6,
    marginHorizontal: gutter,
    paddingLeft: 12,
    paddingVertical: 8,
  },
});
