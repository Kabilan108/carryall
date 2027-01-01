import { nameOf, versionAndSize } from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ChevronDown, ChevronUp, X } from "lucide-react-native";
import type { ComponentRef, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import type { ActionProps } from "./drawer-actions.tsx";
import { Actions } from "./drawer-actions.tsx";
import { afterPull } from "./drawer-behavior.ts";
import { Details } from "./drawer-details.tsx";
import { fonts, useTheme } from "./theme.ts";

interface DrawerProps extends Omit<ActionProps, "entry"> {
  readonly renderPreview: (entry: Entry) => ReactNode;
}

const openSheet = SlideInDown.duration(230);

const closeSheet = SlideOutDown.duration(180);

const dim = FadeIn.duration(190);

const undim = FadeOut.duration(160);

const usePull = (height: number, dismiss: () => void) => {
  const [expanded, setExpanded] = useState(false);
  const gap = Math.max(24, Math.min(height - 360, Math.round(height * 0.32)));
  const offset = useSharedValue(1);
  const start = useSharedValue(0);

  const settle = (next: ReturnType<typeof afterPull>) => {
    if (next === "dismiss") {
      dismiss();

      return;
    }

    setExpanded(next === "expand");
    offset.set(withTiming(next === "expand" ? 0 : 1, { duration: 190 }));
  };

  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    failOffsetX: [-20, 20],
    onActivate: () => {
      "worklet";
      start.set(offset.get());
    },
    onUpdate: ({ translationY }) => {
      "worklet";
      offset.set(Math.max(0, start.get() + translationY / gap));
    },
    onDeactivate: ({ canceled, translationY, velocityY }) => {
      "worklet";
      scheduleOnRN(
        settle,
        afterPull(
          expanded,
          canceled ? 0 : translationY,
          canceled ? 0 : velocityY
        )
      );
    },
  });

  const motion = useAnimatedStyle(() => ({
    height: height - gap * Math.min(1, offset.get()),
    transform: [{ translateY: gap * Math.max(0, offset.get() - 1) }],
  }));

  return {
    expanded,
    pan,
    motion,
    toggle: () => {
      settle(expanded ? "preview" : "expand");
    },
  };
};

const Sheet = ({
  app,
  entry,
  onAction,
  renderPreview,
}: DrawerProps & { readonly entry: Entry }) => {
  const { item, version } = entry;
  const select = useAtomSet(app.selection);
  const c = useTheme();
  const { top, left, right, bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const available = height - top - 12;
  const header = useRef<ComponentRef<typeof Pressable>>(null);

  const dismiss = useCallback(() => {
    select((selection) =>
      selection.id === item.id ? { id: null, version: null } : selection
    );
  }, [item.id, select]);

  const { pan, motion, expanded, toggle } = usePull(available, dismiss);
  const Arrow = expanded ? ChevronDown : ChevronUp;

  useEffect(() => {
    Keyboard.dismiss();

    if (header.current) {
      AccessibilityInfo.sendAccessibilityEvent(header.current, "focus");
    }

    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      dismiss();

      return true;
    });

    return () => {
      back.remove();
    };
  }, [dismiss]);

  return (
    <View
      accessibilityViewIsModal
      collapsable={false}
      style={StyleSheet.absoluteFill}
    >
      <Animated.View entering={dim} exiting={undim} style={styles.shade}>
        <Pressable
          accessible={false}
          onPress={dismiss}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <Animated.View
        entering={openSheet}
        exiting={closeSheet}
        style={[
          styles.sheet,
          {
            backgroundColor: c.panel,
            borderColor: c.line,
            paddingLeft: left,
            paddingRight: right,
          },
          motion,
        ]}
      >
        <GestureDetector gesture={pan}>
          <View collapsable={false}>
            <Pressable accessible={false} focusable={false} onPress={toggle}>
              <View style={[styles.grip, { backgroundColor: c.dim }]} />
            </Pressable>
            <View style={styles.heading}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityHint={expanded ? "Show preview" : "Expand details"}
                onPress={toggle}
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
                <Arrow color={c.dim} size={20} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close details"
                android_ripple={{ color: c.raise, borderless: true }}
                onPress={dismiss}
                style={styles.close}
              >
                <X color={c.ink} size={21} />
              </Pressable>
            </View>
          </View>
        </GestureDetector>
        <View style={styles.flex}>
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
            {renderPreview(entry)}
          </View>
          <ScrollView contentContainerStyle={styles.body} style={styles.flex}>
            <Details app={app} entry={entry} />
          </ScrollView>
        </View>
        <Actions app={app} entry={entry} onAction={onAction} />
      </Animated.View>
    </View>
  );
};

export const Drawer = (props: DrawerProps) => {
  const selected = useAtomValue(props.app.selected);

  return (
    selected && <Sheet {...props} key={selected.item.id} entry={selected} />
  );
};

const styles = StyleSheet.create({
  body: { gap: 16, padding: 16, paddingBottom: 18 },
  close: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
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
    paddingLeft: 18,
    paddingRight: 6,
    paddingBottom: 12,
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
    backgroundColor: "rgba(0,0,0,0.60)",
  },
  sheet: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  summary: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 48,
  },
});
