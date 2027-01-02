import type { App } from "@carryall/client/state/app";
import { plural } from "@carryall/client/view/days";
import { senderNames } from "@carryall/client/view/files";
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
import { useEffect, useState } from "react";
import {
  BackHandler,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { gutter } from "./gallery-layout.ts";
import { SettingsButton } from "./settings.tsx";
import { fonts, hasMaterialYou, useTheme } from "./theme.ts";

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

export const Filters = ({ app }: { readonly app: App }) => {
  const c = useTheme();
  const [filters, setFilters] = useAtom(app.filters);
  const { tabs } = useAtomValue(app.onScreen);

  return (
    <View style={styles.filters}>
      <ScrollView
        horizontal
        contentContainerStyle={styles.machines}
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={styles.flex}
      >
        {tabs.map(({ from, label, count }) => {
          const active = filters.from === from;
          const color = active ? c.onAccent : c.dim;

          return (
            <Pressable
              accessibilityLabel={`${from === null ? "All machines" : `From ${label}`}, ${plural(count, "file")}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              android_ripple={{ color: c.line }}
              key={JSON.stringify(from)}
              onPress={() => {
                setFilters({ ...filters, from });
              }}
              style={[
                styles.chip,
                { backgroundColor: active ? c.accent : c.panel },
              ]}
            >
              {from !== null && <Device app={app} color={color} from={from} />}
              <Text numberOfLines={1} style={[styles.chipText, { color }]}>
                {label}
              </Text>
              <Text style={[styles.count, { color }]}>{count}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={[styles.senders, { borderColor: c.line }]}>
        {senders.map((sender) => {
          const active = filters.addedBy === sender;
          const Icon = sender === "you" ? UserRound : Bot;

          return (
            <Pressable
              accessibilityLabel={`Added by ${senderNames[sender]}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              android_ripple={{ color: c.line }}
              key={sender}
              onPress={() => {
                setFilters({ ...filters, addedBy: active ? null : sender });
              }}
              style={[
                styles.icon,
                { backgroundColor: active ? c.accent : c.panel },
              ]}
            >
              <Icon
                color={active ? c.onAccent : c.dim}
                size={21}
                strokeWidth={1.75}
              />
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
  const fixed = hasMaterialYou ? 128 : 86;
  const stack = width - left - right < 230 * fontScale + fixed;
  const [kept, openPlace] = useAtom(app.openPlace);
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
        {hasMaterialYou && <SettingsButton />}
      </View>
      {[false, true].map((place) => (
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: place === kept }}
          android_ripple={{ color: c.line }}
          key={String(place)}
          onPress={() => {
            Keyboard.dismiss();
            openPlace(place);
          }}
          style={[
            styles.tab,
            stack && styles.flex,
            place === kept && { backgroundColor: c.raise },
          ]}
        >
          <Text
            style={[styles.label, { color: place === kept ? c.ink : c.dim }]}
          >
            {place ? "Kept" : "Recent"}
          </Text>
        </Pressable>
      ))}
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
  const { bottom } = useSafeAreaInsets();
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
          selectionColor={c.raise}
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
    minHeight: 48,
    overflow: "hidden",
    paddingHorizontal: 12,
  },
  chipText: { fontFamily: fonts.medium, fontSize: 15, maxWidth: 160 },
  count: { fontFamily: fonts.regular, fontSize: 14, opacity: 0.8 },
  filters: { alignItems: "center", flexDirection: "row", paddingRight: gutter },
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
    gap: 2,
    paddingHorizontal: gutter,
    paddingVertical: 8,
  },
  heading: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    marginRight: -6,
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
  machines: { paddingLeft: gutter, paddingRight: 8, gap: 6 },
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
  senders: { borderLeftWidth: 1, flexDirection: "row", gap: 4, paddingLeft: 8 },
  tab: {
    alignItems: "center",
    borderRadius: 12,
    justifyContent: "center",
    minHeight: 48,
    overflow: "hidden",
    paddingHorizontal: 12,
  },
  title: {
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: 25,
    letterSpacing: -0.6,
  },
  wide: { flexBasis: "100%" },
  wrapped: { flexWrap: "wrap" },
});
