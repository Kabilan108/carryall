import { createContext, useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent, ViewStyle } from "react-native";
import type {
  PanGesture,
  PanGestureActiveEvent,
} from "react-native-gesture-handler";
import {
  useNativeGesture,
  usePanGesture,
  useSimultaneousGestures,
} from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import type Animated from "react-native-reanimated";
import {
  interpolate,
  ReduceMotion,
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { afterPull, closingTime, resist, slack } from "./drawer-behavior.ts";
import { drawerCurve } from "./motion.ts";

const opening = { duration: 300, easing: drawerCurve };

const settling = { duration: 400, dampingRatio: 0.9 };

const fading = { duration: 160, reduceMotion: ReduceMotion.Never };

const activeOffsetY: [number, number] = [-8, 8];

const failOffsetX: [number, number] = [-20, 20];

export const PicturePull = createContext<{
  readonly pan: PanGesture;
  readonly zoomed: SharedValue<boolean>;
} | null>(null);

export const usePull = (
  height: number,
  compact: boolean,
  gone: boolean,
  onClosed: () => void
) => {
  const still = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const scrollable = compact || expanded;
  const gap = Math.max(24, Math.min(height - 360, Math.round(height * 0.32)));
  const rest = compact ? 0 : 1;
  const offset = useSharedValue((height + slack) / gap);
  const start = useSharedValue(0);
  const size = useSharedValue(0);
  const scrolled = useSharedValue(0);
  const slipped = useSharedValue(0);
  const zoomed = useSharedValue(false);
  const visible = useSharedValue(still ? 0 : 1);
  const opened = useRef(false);
  const details = useAnimatedRef<Animated.ScrollView>();

  const settle = (next: "expand" | "preview", velocity: number | null) => {
    "worklet";
    const target = next === "expand" && !compact ? 0 : rest;
    offset.set(
      velocity === null
        ? withTiming(target, opening)
        : withSpring(target, { ...settling, velocity: velocity / gap })
    );
    scheduleOnRN(setExpanded, next === "expand" && !compact);
  };

  const finish = (finished?: boolean) => {
    "worklet";

    if (finished === true) {
      scheduleOnRN(onClosed);
    }
  };

  const close = (velocity: number) => {
    "worklet";

    if (still) {
      visible.set(withTiming(0, fading, finish));

      return;
    }

    const target = size.get() / gap;
    const duration = closingTime(size.get() - offset.get() * gap, velocity);
    offset.set(withTiming(target, { duration, easing: drawerCurve }, finish));
  };

  const release = (velocity: number, canceled: boolean) => {
    "worklet";
    const distance = (offset.get() - (expanded ? 0 : rest)) * gap;
    const moved = !canceled && Math.abs(distance) > 1;

    const next = afterPull(
      expanded,
      moved ? distance : 0,
      moved ? velocity : 0,
      gap
    );

    if (next === "dismiss") {
      close(velocity);
    } else {
      settle(next, moved ? velocity : 0);
    }
  };

  const grab = () => {
    "worklet";
    start.set(offset.get() * gap);
    slipped.set(0);
  };

  const follow = ({ translationY }: PanGestureActiveEvent) => {
    "worklet";
    offset.set(resist(start.get() + translationY) / gap);
  };

  const followOrScroll = (event: PanGestureActiveEvent) => {
    "worklet";

    if (!scrollable) {
      follow(event);

      return;
    }

    const pulled = start.get() + event.translationY;
    const next = pulled - slipped.get();

    if (next <= 0 || (scrolled.get() > 0 && offset.get() <= 0)) {
      slipped.set(pulled);
      offset.set(0);

      return;
    }

    offset.set(next / gap);
    scrollTo(details, 0, 0, false);
  };

  const drop = ({
    canceled,
    velocityY,
  }: Pick<PanGestureActiveEvent, "velocityY"> & {
    readonly canceled: boolean;
  }) => {
    "worklet";
    release(velocityY, canceled);
  };

  const unzoomed = useDerivedValue(() => !zoomed.get());

  const header = usePanGesture({
    activeOffsetY,
    failOffsetX,
    maxPointers: 1,
    onActivate: grab,
    onUpdate: follow,
    onDeactivate: drop,
  });

  const picture = usePanGesture({
    activeOffsetY,
    enabled: unzoomed,
    failOffsetX,
    maxPointers: 1,
    onActivate: grab,
    onUpdate: follow,
    onDeactivate: drop,
  });

  const body = usePanGesture({
    activeOffsetY,
    failOffsetX,
    maxPointers: 1,
    onActivate: grab,
    onUpdate: followOrScroll,
    onDeactivate: drop,
  });

  const scroll = useSimultaneousGestures(body, useNativeGesture({}));

  const onScroll = useAnimatedScrollHandler(({ contentOffset }) => {
    scrolled.set(contentOffset.y);
  });

  const sheet = useAnimatedStyle<ViewStyle>(() => ({
    transform: [{ translateY: offset.get() * gap }],
  }));

  const footer = useAnimatedStyle<ViewStyle>(() => ({
    transform: [
      { translateY: -gap * Math.min(rest, Math.max(0, offset.get())) },
    ],
  }));

  const shade = useAnimatedStyle<ViewStyle>(() => ({
    opacity:
      size.get() === 0
        ? 0
        : interpolate(offset.get(), [rest, size.get() / gap], [1, 0], "clamp"),
  }));

  const root = useAnimatedStyle<ViewStyle>(() => ({ opacity: visible.get() }));

  useEffect(() => {
    if (gone) {
      close(0);
    } else if (opened.current) {
      settle(expanded ? "expand" : "preview", null);
      visible.set(withTiming(1, fading));
    }
  }, [gone]);

  return {
    close: () => {
      close(0);
    },
    details,
    expanded,
    footer,
    header,
    onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
      const tall = nativeEvent.layout.height - slack;
      size.set(tall);

      if (!opened.current) {
        opened.current = true;
        offset.set(tall / gap);
        offset.set(withTiming(rest, opening));
        visible.set(withTiming(1, fading));
      }
    },
    onScroll,
    picture: { pan: picture, zoomed },
    root,
    scroll,
    scrollable,
    shade,
    sheet,
    toggle: () => {
      settle(expanded ? "preview" : "expand", null);
    },
  };
};
