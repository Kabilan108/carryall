import type { App } from "@carryall/client/state/app";
import { timeAgo } from "@carryall/client/view/days";
import type { FileType } from "@carryall/client/view/files";
import {
  lengthLabel,
  nameOf,
  senderNames,
  thumbnailOf,
  typeOf,
  versionAndSize,
} from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { markWords, whereLabel } from "@carryall/client/view/search";
import { hasSheet, sheetAround, sheetText } from "@carryall/client/view/sheets";
import type { Match, Version } from "@carryall/contracts/domain";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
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
  Mic,
  NotebookText,
  Smartphone,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { memo, useCallback, useMemo, useState } from "react";
import {
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  useAnimatedRef,
  useAnimatedScrollHandler,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Device } from "./gallery-controls.tsx";
import type { GridRow } from "./gallery-layout.ts";
import { galleryLayout, gap, gutter } from "./gallery-layout.ts";
import { rest, Scrubber, wake } from "./gallery-scrubber.tsx";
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
    <Text
      allowFontScaling={false}
      numberOfLines={10}
      style={[styles.sheet, { backgroundColor: theme.paper, color: theme.ink }]}
    >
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

const Excerpt = ({ match }: { readonly match: Match }) => {
  const c = useTheme();
  const { before, hit, after } = sheetAround(match);

  return (
    <View style={styles.excerpt}>
      <Text style={[styles.note, { color: c.dim }]}>{whereLabel(match)}</Text>
      <Text style={[styles.body, { color: c.ink }]}>
        {before}
        <Text style={[styles.mark, { color: c.amber }]}>{hit}</Text>
        {after}
      </Text>
    </View>
  );
};

const Result = ({
  app,
  entry,
  words,
}: TileProps & { readonly words: string }) => {
  const c = useTheme();
  const { item, match, version } = entry;
  const name = nameOf(item, version);
  const select = useAtomSet(app.selection);
  const now = useAtomValue(app.now);

  return (
    <Pressable
      accessibilityRole="button"
      android_ripple={{ color: c.raise }}
      onPress={() => {
        Keyboard.dismiss();
        select({ id: item.id, version: null });
      }}
      style={[styles.result, { borderColor: c.line }]}
    >
      <View style={styles.summary}>
        <View
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.picture,
            styles.preview,
            { backgroundColor: c.well, borderColor: c.line },
          ]}
        >
          <Picture app={app} entry={entry} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.heading, { color: c.ink }]}>
            {markWords(name, words).map(({ hit, start, text }) => (
              <Text
                key={start}
                style={hit && [styles.mark, { color: c.amber }]}
              >
                {text}
              </Text>
            ))}
          </Text>
          <Text style={[styles.note, { color: c.dim }]}>
            {versionAndSize(item, version)} ·{" "}
            {timeAgo(app.place, version.createdAt, now)}
          </Text>
          <View style={styles.source}>
            <Device app={app} color={c.dim} from={version.from} />
            <Text style={[styles.note, { color: c.dim }]}>
              {version.from} · {senderNames[version.addedBy]}
            </Text>
          </View>
        </View>
      </View>
      {match && <Excerpt match={match} />}
    </Pressable>
  );
};

const Tile = memo(
  ({
    app,
    entry,
    width,
    height,
  }: TileProps & { readonly width: number; readonly height: number }) => {
    const c = useTheme();
    const { item, version } = entry;
    const name = nameOf(item, version);
    const picked = useAtomValue(app.selection, ({ id }) => id === item.id);
    const select = useAtomSet(app.selection);

    return (
      <Pressable
        accessibilityLabel={`${name}, ${version.from}, ${senderNames[version.addedBy]}, ${versionAndSize(item, version)}`}
        accessibilityRole="button"
        accessibilityState={{ selected: picked }}
        onPress={() => {
          Keyboard.dismiss();
          select({ id: item.id, version: null });
        }}
        style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1, width })}
        unstable_pressDelay={80}
      >
        <View
          style={[
            styles.picture,
            {
              backgroundColor: c.well,
              borderColor: c.line,
              height,
              marginBottom: 6,
            },
            picked && {
              outlineColor: c.ink,
              outlineWidth: 2,
              outlineOffset: 2,
            },
          ]}
        >
          <Picture app={app} entry={entry} />
          {version.seconds !== null && (
            <Text
              style={[
                styles.duration,
                { backgroundColor: c.page, color: c.ink },
              ]}
            >
              {lengthLabel(version.seconds)}
            </Text>
          )}
        </View>
        <Text
          ellipsizeMode="middle"
          numberOfLines={1}
          style={[styles.name, { color: c.ink }]}
        >
          {name}
        </Text>
        <View style={styles.source}>
          <Device app={app} color={c.dim} from={version.from} />
          <Text numberOfLines={1} style={[styles.note, { color: c.dim }]}>
            {version.from}
          </Text>
        </View>
      </Pressable>
    );
  }
);

const Grid = ({ app }: { readonly app: App }) => {
  const c = useTheme();
  const { left, right } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const { groups, rail } = useAtomValue(app.onScreen);
  const [viewport, setViewport] = useState(0);
  const list = useAnimatedRef<FlatList<GridRow>>();
  const scrolled = useSharedValue(0);
  const awake = useSharedValue(0);

  const layout = useMemo(
    () => galleryLayout(groups, width - left - right, fontScale),
    [groups, width, left, right, fontScale]
  );

  const onScroll = useAnimatedScrollHandler({
    onScroll: ({ contentOffset }) => {
      scrolled.set(contentOffset.y);
    },
    onBeginDrag: () => {
      wake(awake);
    },
    onEndDrag: () => {
      rest(awake);
    },
    onMomentumBegin: () => {
      wake(awake);
    },
    onMomentumEnd: () => {
      rest(awake);
    },
  });

  const renderRow = useCallback(
    ({ item: { content, length } }: { readonly item: GridRow }) =>
      "day" in content ? (
        <View
          style={[
            layout.stacked ? styles.stacked : styles.day,
            { height: length, backgroundColor: c.page },
          ]}
        >
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={[styles.heading, { color: c.ink }]}
          >
            {content.name}
          </Text>
          {content.note !== "" && (
            <Text numberOfLines={1} style={[styles.note, { color: c.dim }]}>
              {content.note}
            </Text>
          )}
        </View>
      ) : (
        <View style={[styles.row, { height: length }]}>
          {content.map((entry) => (
            <Tile
              app={app}
              entry={entry}
              height={layout.pictureHeight}
              key={entry.item.id}
              width={layout.tileWidth}
            />
          ))}
        </View>
      ),
    [app, c, layout]
  );

  return (
    <View
      onLayout={({ nativeEvent }) => {
        setViewport(nativeEvent.layout.height);
      }}
      style={styles.flex}
    >
      <Animated.FlatList
        contentContainerStyle={styles.list}
        data={layout.rows}
        getItemLayout={(_, index) => Array.getUnsafe(layout.rows, index)}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        ref={list}
        renderItem={renderRow}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={rail.length === 1}
        stickyHeaderIndices={layout.headers}
        windowSize={5}
      />
      {rail.length > 1 && (
        <Scrubber
          awake={awake}
          days={rail}
          height={layout.height}
          list={list}
          offsets={layout.offsets}
          scrolled={scrolled}
          viewport={viewport}
        />
      )}
    </View>
  );
};

const Results = ({ app }: { readonly app: App }) => {
  const { groups, words } = useAtomValue(app.onScreen);

  const entries = useMemo(
    () => groups.flatMap((group) => group.entries),
    [groups]
  );

  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={entries}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      keyExtractor={({ item }) => item.id}
      renderItem={({ item }) => <Result app={app} entry={item} words={words} />}
      windowSize={5}
    />
  );
};

export const Files = ({ app }: { readonly app: App }) => {
  const { filters, waiting, words } = useAtomValue(app.onScreen);

  return (
    <View
      accessibilityState={{ busy: waiting }}
      importantForAccessibility={waiting ? "no-hide-descendants" : "auto"}
      key={JSON.stringify([filters, words])}
      pointerEvents={waiting ? "none" : "auto"}
      style={[styles.flex, waiting && styles.pending]}
    >
      {words === "" ? <Grid app={app} /> : <Results app={app} />}
    </View>
  );
};

const styles = StyleSheet.create({
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  day: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    paddingRight: 20,
  },
  duration: {
    borderRadius: 6,
    bottom: 6,
    fontFamily: fonts.medium,
    fontSize: 12,
    paddingHorizontal: 5,
    paddingVertical: 1,
    position: "absolute",
    right: 6,
  },
  excerpt: { gap: 2, marginTop: 10 },
  flex: { flex: 1 },
  heading: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 23 },
  list: { paddingHorizontal: gutter },
  mark: { fontFamily: fonts.bold, textDecorationLine: "underline" },
  name: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  note: {
    flexShrink: 1,
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  pending: { opacity: 0.5 },
  picture: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    overflow: "hidden",
  },
  preview: { height: 74, width: 74 },
  result: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 16 },
  row: { flexDirection: "row", gap },
  sheet: {
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    fontFamily: fonts.regular,
    fontSize: 7,
    height: "100%",
    lineHeight: 9,
    padding: 7,
    top: "10%",
    width: "75%",
  },
  summary: { flexDirection: "row", gap: 12, alignItems: "center" },
  source: { alignItems: "center", flexDirection: "row", gap: 5 },
  stacked: { justifyContent: "center", paddingRight: 20 },
});
