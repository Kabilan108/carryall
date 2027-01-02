import type { App } from "@carryall/client/state/app";
import { plural } from "@carryall/client/view/days";
import { senderNames } from "@carryall/client/view/files";
import type { MachineTab } from "@carryall/client/view/listing";
import type { DeviceKind, Sender } from "@carryall/contracts/domain";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import type { LucideIcon } from "lucide-react-native";
import {
  Bot,
  Laptop,
  MonitorSmartphone,
  PcCase,
  Plus,
  Search,
  Server,
  Smartphone,
  Tablet,
  UserRound,
  X,
} from "lucide-react-native";
import type { ComponentRef } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BackHandler,
  I18nManager,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { gutter } from "./gallery-layout.ts";
import { useBottomInset } from "./keyboard.ts";
import { drawerCurve } from "./motion.ts";
import { SettingsButton } from "./settings.tsx";
import { fonts, useTheme } from "./theme.ts";

const devices: Readonly<Record<DeviceKind, LucideIcon>> = {
  desktop: PcCase,
  laptop: Laptop,
  phone: Smartphone,
  server: Server,
  tablet: Tablet,
};

export const Device = ({
  app,
  color,
  from,
}: {
  readonly app: App;
  readonly color: string;
  readonly from: string;
}) => {
  const kind = useAtomValue(app.deviceKinds)[from];
  const Icon = kind ? devices[kind] : MonitorSmartphone;

  return <Icon color={color} size={15} strokeWidth={1.75} />;
};

const senders: readonly Sender[] = ["you", "agent"];

export const Filters = ({
  app,
  tabs,
}: {
  readonly app: App;
  readonly tabs: readonly MachineTab[];
}) => {
  const c = useTheme();
  const [filters, setFilters] = useAtom(app.filters);
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const centers = useRef(new Map<string | null, number>());
  const [width, setWidth] = useState(0);
  const still = useReducedMotion();

  const reveal = (center: number) => {
    if (width > 0) {
      strip.current?.scrollTo({
        x: Math.max(0, center - width / 2),
        animated: !still,
      });
    }
  };

  useLayoutEffect(() => {
    const center = centers.current.get(filters.from);

    if (center !== undefined) {
      reveal(center);
    }
  }, [filters.from, width]);

  return (
    <View style={styles.filters}>
      <ScrollView
        horizontal
        ref={strip}
        onLayout={({ nativeEvent }) => {
          setWidth(nativeEvent.layout.width);
        }}
        contentContainerStyle={styles.machines}
        fadingEdgeLength={{ start: 0, end: 24 }}
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={styles.flex}
      >
        {tabs.map(({ from, label, count }) => {
          const active = filters.from === from;
          const on = from === null ? c.ink : c.onAccent;
          const color = active ? on : c.dim;
          const fill = from === null ? c.raise : c.accent;

          return (
            <Pressable
              accessibilityLabel={`${from === null ? "All machines" : `From ${label}`}, ${plural(count, "file")}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              key={JSON.stringify(from)}
              onLayout={({ nativeEvent }) => {
                const { x, width: chipWidth } = nativeEvent.layout;
                const center = x + chipWidth / 2;
                centers.current.set(from, center);

                if (active) {
                  reveal(center);
                }
              }}
              onPress={() => {
                setFilters({ ...filters, from });
              }}
              style={({ pressed }) => [
                styles.target,
                pressed && styles.pressed,
              ]}
              unstable_pressDelay={80}
            >
              <View
                style={[
                  styles.chip,
                  { backgroundColor: active ? fill : c.panel },
                ]}
              >
                {from !== null && (
                  <Device app={app} color={color} from={from} />
                )}
                <Text numberOfLines={1} style={[styles.chipText, { color }]}>
                  {label}
                </Text>
                <Text style={[styles.count, { color }]}>{count}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={styles.senders}>
        {senders.map((sender) => {
          const active = filters.addedBy === sender;
          const Icon = sender === "you" ? UserRound : Bot;

          return (
            <Pressable
              accessibilityLabel={`Added by ${senderNames[sender]}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              key={sender}
              onPress={() => {
                setFilters({ ...filters, addedBy: active ? null : sender });
              }}
              style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
            >
              <View
                style={[
                  styles.sender,
                  { backgroundColor: active ? c.accent : c.panel },
                ]}
              >
                <Icon
                  color={active ? c.onAccent : c.dim}
                  size={19}
                  strokeWidth={1.75}
                />
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

export const Header = ({ app }: { readonly app: App }) => {
  const c = useTheme();
  const { left, right } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const switchWidth = 8 + 2 * (22 + 51 * Math.max(1, fontScale));
  const stack = width - left - right < 118 * fontScale + switchWidth + 80;
  const [kept, openPlace] = useAtom(app.openPlace);
  const end = I18nManager.isRTL ? "-100%" : "100%";

  const indicator = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: withTiming(kept ? end : "0%", {
          duration: 240,
          easing: drawerCurve,
        }),
      },
    ],
  }));

  const { search } = useAtomValue(app.contents);
  const { total } = useAtomValue(app.onScreen);
  const busy = useAtomValue(app.searchAnswer, AsyncResult.isWaiting);
  let title = "Carryall";

  if (search.words !== "") {
    title = search.pending ? "Searching" : plural(total, "result");

    if (search.failed) {
      title = busy ? "Searching" : "Search";
    }
  }

  return (
    <View style={[styles.header, stack && styles.wrapped]}>
      <View style={[styles.heading, stack && styles.wide]}>
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole="header"
          numberOfLines={1}
          style={[styles.title, { color: c.ink }]}
        >
          {title}
        </Text>
        <SettingsButton app={app} />
      </View>
      <View
        accessibilityRole="tablist"
        style={[
          styles.tabs,
          { backgroundColor: c.panel },
          stack ? styles.wide : { width: switchWidth },
        ]}
      >
        <View pointerEvents="none" style={styles.track}>
          <Animated.View
            style={[styles.indicator, { backgroundColor: c.raise }, indicator]}
          />
        </View>
        {[false, true].map((place) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: place === kept }}
            key={String(place)}
            onPress={() => {
              Keyboard.dismiss();
              openPlace(place);
            }}
            style={({ pressed }) => [
              styles.target,
              styles.flex,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.tab}>
              <Text
                style={[
                  styles.tabText,
                  { color: place === kept ? c.ink : c.dim },
                ]}
              >
                {place ? "Kept" : "Recent"}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
};

export const SearchBar = ({
  app,
  onAdd,
}: {
  readonly app: App;
  readonly onAdd: () => void;
}) => {
  const c = useTheme();
  const bottom = useBottomInset();
  const [query, setQuery] = useAtom(app.query);
  const [focused, setFocused] = useState(false);
  const open = useAtomValue(app.selected, (entry) => entry !== null);
  const canClear = query !== "" && !open;

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (!canClear) {
          return false;
        }

        Keyboard.dismiss();
        setQuery("");

        return true;
      }
    );

    return () => {
      subscription.remove();
    };
  }, [canClear, setQuery]);

  return (
    <View
      style={[
        styles.footer,
        {
          backgroundColor: c.page,
          borderColor: c.line,
          paddingBottom: bottom + 10,
        },
      ]}
    >
      <View
        style={[
          styles.search,
          { backgroundColor: c.panel, borderColor: focused ? c.dim : c.line },
        ]}
      >
        <Search size={19} color={c.dim} />
        <TextInput
          accessibilityLabel="Search names and contents"
          accessibilityRole="search"
          autoCapitalize="none"
          autoCorrect={false}
          onBlur={() => {
            setFocused(false);
          }}
          onChangeText={setQuery}
          onFocus={() => {
            setFocused(true);
          }}
          placeholder="Search files"
          placeholderTextColor={c.dim}
          returnKeyType="search"
          selectionColor={c.selection}
          cursorColor={c.ink}
          style={[styles.flex, styles.label, { color: c.ink }]}
          value={query}
        />
        {query !== "" && (
          <Pressable
            accessibilityLabel="Clear search"
            accessibilityRole="button"
            onPress={() => {
              setQuery("");
            }}
            style={styles.icon}
          >
            <X size={20} color={c.dim} />
          </Pressable>
        )}
      </View>
      <Pressable
        accessibilityLabel="Add files"
        accessibilityRole="button"
        android_ripple={{ color: c.dim }}
        onPress={() => {
          Keyboard.dismiss();
          onAdd();
        }}
        style={[styles.icon, styles.add, { backgroundColor: c.accent }]}
      >
        <Plus color={c.onAccent} size={24} />
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  add: { borderRadius: 16, height: 52, width: 52 },
  chip: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 12,
  },
  chipText: { fontFamily: fonts.medium, fontSize: 15, maxWidth: 160 },
  count: {
    fontFamily: fonts.regular,
    fontSize: 14,
    fontVariant: ["tabular-nums"],
    opacity: 0.8,
  },
  filters: {
    alignItems: "center",
    flexDirection: "row",
    paddingRight: gutter - 5,
  },
  flex: { flex: 1 },
  footer: {
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: gutter,
    paddingTop: 10,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    paddingBottom: 4,
    paddingHorizontal: gutter,
    paddingTop: 8,
  },
  heading: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
  },
  icon: {
    alignItems: "center",
    borderRadius: 12,
    height: 48,
    justifyContent: "center",
    overflow: "hidden",
    width: 48,
  },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  machines: { gap: 6, paddingLeft: gutter, paddingRight: 24 },
  pressed: { opacity: 0.65 },
  search: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    flex: 1,
    flexDirection: "row",
    gap: 8,
    minHeight: 52,
    paddingLeft: 14,
  },
  sender: {
    alignItems: "center",
    borderRadius: 12,
    height: 38,
    justifyContent: "center",
    width: 38,
  },
  senders: { flexDirection: "row" },
  indicator: { borderRadius: 10, height: "100%", width: "50%" },
  track: { position: "absolute", left: 4, right: 4, top: 4, bottom: 4 },
  tab: { alignItems: "center", justifyContent: "center", paddingVertical: 6 },
  tabs: { borderRadius: 14, flexDirection: "row", paddingHorizontal: 4 },
  tabText: { fontFamily: fonts.medium, fontSize: 15 },
  target: { justifyContent: "center", minHeight: 48 },
  title: {
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: 27,
    letterSpacing: -0.7,
  },
  wide: { flexBasis: "100%" },
  wrapped: { flexWrap: "wrap" },
});
