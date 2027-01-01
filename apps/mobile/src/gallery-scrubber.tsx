import type { RailDay } from "@carryall/client/view/listing";
import { ChevronsUpDown } from "lucide-react-native";
import type { Ref } from "react";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { dayAt, gutter } from "./gallery-layout.ts";
import { fonts, useTheme } from "./theme.ts";

export interface ScrubberRef {
  readonly scroll: (offset: number) => void;
}

const handle = 54;

const clamp = (fraction: number) => Math.min(1, Math.max(0, fraction));

export const Scrubber = ({
  days,
  height,
  offsets,
  onScroll,
  ref,
  viewport,
}: {
  readonly days: readonly RailDay[];
  readonly height: number;
  readonly offsets: readonly number[];
  readonly onScroll: (offset: number) => void;
  readonly ref: Ref<ScrubberRef>;
  readonly viewport: number;
}) => {
  const c = useTheme();
  const [scrollTop, setScrollTop] = useState(0);
  const start = useRef<number | null>(null);
  const [held, setHeld] = useState(false);
  const travel = viewport - handle;
  const range = height - viewport;
  const fraction = range > 0 ? clamp(scrollTop / range) : 0;
  const index = dayAt(offsets, handle / 2 + fraction * (height - handle));
  const day = days[index];

  useImperativeHandle(
    ref,
    () => ({
      scroll: (offset) => {
        if (start.current === null) {
          setScrollTop(offset);
        }
      },
    }),
    []
  );

  const hidden = travel < handle || range <= 0 || !day;
  useEffect(() => {
    if (hidden) {
      start.current = null;
      setHeld(false);
    }
  }, [hidden]);

  if (hidden) {
    return null;
  }

  const seek = (next: number) => {
    const offset = clamp(next) * range;
    setScrollTop(offset);
    onScroll(offset);
  };

  const release = () => {
    start.current = null;
    setHeld(false);
  };

  return (
    <View
      pointerEvents="box-none"
      style={[styles.track, { top: fraction * travel }]}
    >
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
      <View
        accessible
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        accessibilityLabel="Scroll by day"
        accessibilityRole="adjustable"
        accessibilityValue={{ text: day.label }}
        onAccessibilityAction={({ nativeEvent }) => {
          const next =
            index + (nativeEvent.actionName === "increment" ? 1 : -1);

          const offset = offsets[next];

          if (offset !== undefined) {
            const center = (offset + (offsets[next + 1] ?? height)) / 2;
            seek((center - handle / 2) / (height - handle));
          }
        }}
        onResponderGrant={({ nativeEvent }) => {
          start.current = nativeEvent.pageY - fraction * travel;
          setHeld(true);
        }}
        onResponderMove={({ nativeEvent }) => {
          if (start.current !== null) {
            seek((nativeEvent.pageY - start.current) / travel);
          }
        }}
        onResponderRelease={release}
        onResponderTerminate={release}
        onResponderTerminationRequest={() => false}
        onStartShouldSetResponder={() => true}
        style={styles.target}
      >
        <View
          style={[
            styles.grip,
            { backgroundColor: held ? c.accent : c.raise, borderColor: c.line },
          ]}
        >
          <ChevronsUpDown color={held ? c.onAccent : c.ink} size={18} />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  grip: {
    alignItems: "center",
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    height: 46,
    justifyContent: "center",
    width: 28,
  },
  label: {
    borderRadius: 22,
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  target: {
    alignItems: "center",
    justifyContent: "center",
    width: 48,
    height: handle,
  },
  track: {
    alignItems: "center",
    flexDirection: "row",
    height: handle,
    justifyContent: "flex-end",
    left: gutter,
    position: "absolute",
    right: 0,
  },
});
