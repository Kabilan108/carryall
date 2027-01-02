import type { RailDay } from "@carryall/client/view/listing";
import { ChevronsUpDown } from "lucide-react-native";
import { useEffect, useState } from "react";
import type { FlatList, ViewStyle } from "react-native";
import { StyleSheet, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import type { AnimatedRef, SharedValue } from "react-native-reanimated";
import Animated, {
  ReduceMotion,
  scrollTo,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { GridRow } from "./gallery-layout.ts";
import { dayAt, gutter } from "./gallery-layout.ts";
import { fonts, useTheme } from "./theme.ts";

const handle = 54;

const clamp = (fraction: number) => {
  "worklet";

  return Math.min(1, Math.max(0, fraction));
};

export const wake = (awake: SharedValue<number>) => {
  "worklet";
  awake.set(withTiming(1, { duration: 140 }));
};

export const rest = (awake: SharedValue<number>) => {
  "worklet";
  awake.set(
    withDelay(
      900,
      withTiming(0, { duration: 200, reduceMotion: ReduceMotion.System }),
      ReduceMotion.Never
    )
  );
};

export const Scrubber = ({
  awake,
  days,
  height,
  list,
  offsets,
  scrolled,
  viewport,
}: {
  readonly awake: SharedValue<number>;
  readonly days: readonly RailDay[];
  readonly height: number;
  readonly list: AnimatedRef<FlatList<GridRow>>;
  readonly offsets: readonly number[];
  readonly scrolled: SharedValue<number>;
  readonly viewport: number;
}) => {
  const c = useTheme();
  const start = useSharedValue(0);
  const [held, setHeld] = useState(false);
  const [wide, setWide] = useState(false);
  const [index, setIndex] = useState(0);
  const travel = viewport - handle;
  const range = height - viewport;
  const current = Math.min(index, days.length - 1);
  const day = days[current];
  const hidden = travel < handle || range <= 0 || !day;

  useEffect(() => {
    if (hidden && held) {
      setHeld(false);
      rest(awake);
    }
  }, [awake, held, hidden]);

  const fraction = (position: number) => {
    "worklet";

    return range > 0 ? clamp(position / range) : 0;
  };

  useAnimatedReaction(
    () =>
      dayAt(offsets, handle / 2 + fraction(scrolled.get()) * (height - handle)),
    (next, previous) => {
      if (next !== previous) {
        scheduleOnRN(setIndex, next);
      }
    }
  );

  useAnimatedReaction(
    () => awake.get() > 0,
    (next, previous) => {
      if (next !== previous) {
        scheduleOnRN(setWide, next);
      }
    }
  );

  const seek = (next: number) => {
    "worklet";
    const offset = clamp(next) * range;
    scrolled.set(offset);
    scrollTo(list, 0, offset, false);
  };

  const pan = usePanGesture({
    minDistance: 1,
    onBegin: () => {
      "worklet";
      start.set(fraction(scrolled.get()));
      scrollTo(list, 0, scrolled.get(), false);
      wake(awake);
      scheduleOnRN(setHeld, true);
    },
    onUpdate: ({ translationY }) => {
      "worklet";
      seek(start.get() + translationY / travel);
    },
    onFinalize: () => {
      "worklet";
      rest(awake);
      scheduleOnRN(setHeld, false);
    },
  });

  const position = useAnimatedStyle<ViewStyle>(() => ({
    transform: [{ translateY: fraction(scrolled.get()) * travel }],
  }));

  const resting = useAnimatedStyle<ViewStyle>(() => ({
    opacity: 1 - awake.get(),
  }));

  const waking = useAnimatedStyle<ViewStyle>(() => ({
    opacity: awake.get(),
    transform: [
      { translateX: 8 * (1 - awake.get()) },
      { scale: 0.9 + 0.1 * awake.get() },
    ],
  }));

  if (hidden) {
    return null;
  }

  return (
    <Animated.View pointerEvents="box-none" style={[styles.track, position]}>
      {held && (
        <Text
          numberOfLines={1}
          pointerEvents="none"
          style={[
            styles.label,
            { backgroundColor: c.accent, color: c.onAccent },
          ]}
        >
          {day.name}
        </Text>
      )}
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          accessibilityLabel="Scroll by day"
          accessibilityRole="adjustable"
          accessibilityValue={{ text: day.label }}
          collapsable={false}
          onAccessibilityAction={({ nativeEvent }) => {
            const next =
              current + (nativeEvent.actionName === "increment" ? 1 : -1);

            const offset = offsets[next];

            if (offset !== undefined) {
              const center = (offset + (offsets[next + 1] ?? height)) / 2;

              const target =
                clamp((center - handle / 2) / (height - handle)) * range;

              scrolled.set(target);
              list.current?.scrollToOffset({ animated: false, offset: target });
            }
          }}
          style={[styles.target, wide && styles.wide]}
        >
          <Animated.View
            style={[styles.pill, { backgroundColor: c.dim }, resting]}
          />
          <Animated.View
            style={[
              styles.grip,
              {
                backgroundColor: held ? c.accent : c.raise,
                borderColor: c.line,
              },
              waking,
            ]}
          >
            <ChevronsUpDown color={held ? c.onAccent : c.ink} size={18} />
          </Animated.View>
        </View>
      </GestureDetector>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  grip: {
    alignItems: "center",
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    height: 46,
    justifyContent: "center",
    position: "absolute",
    right: 8,
    width: 30,
  },
  label: {
    borderRadius: 22,
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  pill: {
    borderRadius: 2,
    height: 36,
    position: "absolute",
    right: 5,
    width: 4,
  },
  target: { height: handle, justifyContent: "center", width: 28 },
  track: {
    alignItems: "center",
    flexDirection: "row",
    height: handle,
    justifyContent: "flex-end",
    left: gutter,
    position: "absolute",
    right: 0,
    top: 0,
  },
  wide: { width: 48 },
});
