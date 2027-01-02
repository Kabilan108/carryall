import { nameOf, versionAndSize } from "@carryall/client/view/files";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Effect } from "effect";
import { ChevronDown, ChevronUp, X } from "lucide-react-native";
import type { ComponentRef } from "react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ActionProps } from "./drawer-actions.tsx";
import { Actions } from "./drawer-actions.tsx";
import { drawerPreview, slack } from "./drawer-behavior.ts";
import { Details } from "./drawer-details.tsx";
import { PicturePull, usePull } from "./drawer-pull.ts";
import { Preview } from "./preview.tsx";
import { fonts, useTheme } from "./theme.ts";

interface SheetProps extends ActionProps {
  readonly gone: boolean;
  readonly onClosed: () => void;
}

const Sheet = ({ app, entry, gone, onAction, onClosed }: SheetProps) => {
  const kind = drawerPreview(entry);
  const compact = kind === "none";
  const { item, version } = entry;
  const c = useTheme();
  const { top, left, right, bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const available = height - top - 12;
  const header = useRef<ComponentRef<typeof Pressable>>(null);

  const pull = usePull(available, compact, gone, onClosed);
  const { expanded, toggle } = pull;
  const { pan, zoomed } = pull.picture;
  const picture = useMemo(() => ({ pan, zoomed }), [pan, zoomed]);
  const Arrow = expanded ? ChevronDown : ChevronUp;
  const hint = expanded ? "Show preview" : "Expand details";

  const goBack = useEffectEvent(pull.close);

  const showAll = useEffectEvent((reading: boolean) => {
    if (reading && !gone && !compact && !expanded) {
      toggle();
    }
  });

  useEffect(() => {
    Keyboard.dismiss();

    if (header.current) {
      AccessibilityInfo.sendAccessibilityEvent(header.current, "focus");
    }

    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack();

      return true;
    });

    return () => {
      back.remove();
    };
  }, []);

  useEffect(
    () =>
      gone || compact
        ? undefined
        : Effect.runCallback(
            Effect.promise(() =>
              AccessibilityInfo.isScreenReaderEnabled()
            ).pipe(
              Effect.tap((reading) =>
                Effect.sync(() => {
                  showAll(reading);
                })
              )
            )
          ),
    [gone, compact]
  );

  return (
    <Animated.View
      pointerEvents={gone ? "none" : "auto"}
      importantForAccessibility={gone ? "no-hide-descendants" : "auto"}
      accessibilityViewIsModal
      collapsable={false}
      style={[StyleSheet.absoluteFill, pull.root]}
    >
      <Animated.View style={[styles.shade, pull.shade]}>
        <Pressable
          accessible={false}
          onPress={pull.close}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <Animated.View
        onLayout={pull.onLayout}
        style={[
          styles.sheet,
          compact
            ? { maxHeight: available + slack }
            : { height: available + slack },
          {
            backgroundColor: c.panel,
            borderColor: c.line,
            paddingLeft: left,
            paddingRight: right,
          },
          pull.sheet,
        ]}
      >
        <GestureDetector gesture={pull.header}>
          <View collapsable={false}>
            <Pressable
              accessible={false}
              focusable={false}
              disabled={compact}
              onPress={toggle}
            >
              <View style={[styles.grip, { backgroundColor: c.dim }]} />
            </Pressable>
            <View style={styles.heading}>
              <Pressable
                accessibilityRole={compact ? "header" : "button"}
                accessibilityState={compact ? undefined : { expanded }}
                accessibilityHint={compact ? undefined : hint}
                onPress={compact ? undefined : toggle}
                ref={header}
                style={styles.summary}
              >
                <View style={styles.flex}>
                  <Text
                    numberOfLines={2}
                    style={[styles.name, { color: c.ink }]}
                  >
                    {nameOf(item, version)}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.info, { color: c.dim }]}
                  >
                    {versionAndSize(item, version)}
                    {item.kept && " · Kept"}
                  </Text>
                </View>
                {!compact && <Arrow color={c.dim} size={20} />}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close details"
                android_ripple={{ color: c.raise, borderless: true }}
                onPress={pull.close}
                style={styles.close}
              >
                <X color={c.ink} size={21} />
              </Pressable>
            </View>
          </View>
        </GestureDetector>
        <View style={compact ? styles.compact : styles.flex}>
          {!compact && (
            <View
              key={version.number}
              style={[
                styles.preview,
                {
                  height: Math.round((available - bottom) * 0.36),
                  backgroundColor: c.well,
                },
              ]}
            >
              <PicturePull value={picture}>
                <Preview app={app} entry={entry} kind={kind} />
              </PicturePull>
            </View>
          )}
          <GestureDetector gesture={pull.scroll}>
            <Animated.ScrollView
              contentContainerStyle={styles.body}
              onScroll={pull.onScroll}
              overScrollMode="never"
              ref={pull.details}
              scrollEnabled={pull.scrollable}
              style={compact ? styles.compact : styles.flex}
            >
              <Details app={app} entry={entry} />
            </Animated.ScrollView>
          </GestureDetector>
        </View>
        <Animated.View style={[{ backgroundColor: c.panel }, pull.footer]}>
          <Actions app={app} entry={entry} onAction={onAction} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
};

export const Drawer = (props: Omit<ActionProps, "entry">) => {
  const selected = useAtomValue(props.app.selected);
  const select = useAtomSet(props.app.selection);
  const [shown, setShown] = useState(selected);

  if (selected !== null && selected !== shown) {
    setShown(selected);
  }

  return (
    shown && (
      <Sheet
        {...props}
        entry={shown}
        gone={selected === null}
        key={shown.item.id}
        onClosed={() => {
          select((selection) =>
            selection.id === shown.item.id
              ? { id: null, version: null }
              : selection
          );
          setShown((current) =>
            current?.item.id === shown.item.id ? null : current
          );
        }}
      />
    )
  );
};

const styles = StyleSheet.create({
  body: { gap: 16, padding: 16, paddingTop: 12 },
  close: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  compact: { flexShrink: 1, flexGrow: 0 },
  flex: { flex: 1 },
  grip: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: 2,
    marginTop: 10,
    marginBottom: 6,
  },
  heading: {
    alignItems: "center",
    flexDirection: "row",
    paddingLeft: 16,
    paddingRight: 2,
    paddingBottom: 4,
  },
  info: { fontFamily: fonts.regular, fontSize: 14 },
  name: { fontFamily: fonts.bold, fontSize: 19, letterSpacing: -0.25 },
  preview: {
    borderRadius: 14,
    marginHorizontal: 16,
    maxHeight: "78%",
    overflow: "hidden",
  },
  shade: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  sheet: {
    position: "absolute",
    bottom: -slack,
    left: 0,
    right: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    paddingBottom: slack,
  },
  summary: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 48,
  },
});
