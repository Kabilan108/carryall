import type { App } from "@carryall/client/state/app";
import { entryOf, machineTabs } from "@carryall/client/view/listing";
import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Settings as Gear,
  X,
} from "lucide-react-native";
import { useState } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { inOrder, swapMachines } from "./machine-order-list.ts";
import { useMachineOrder } from "./machine-order.ts";
import { rise } from "./motion.ts";
import { fonts, hasMaterialYou, usesMaterialYou, useTheme } from "./theme.ts";

const themes = [
  { dynamic: false, name: "Black", note: "Always black, day and night" },
  {
    dynamic: true,
    name: "Material You",
    note: "Your wallpaper colors, in light or dark mode",
  },
];

const ThemeChoice = ({ close }: { readonly close: () => void }) => {
  const c = useTheme();
  const [current, choose] = useAtom(usesMaterialYou);

  return (
    <View>
      <Text style={[styles.note, styles.group, { color: c.dim }]}>Theme</Text>
      <View
        accessibilityLabel="Theme"
        accessibilityRole="radiogroup"
        style={styles.choices}
      >
        {themes.map(({ dynamic, name, note }) => (
          <Pressable
            accessibilityLabel={`${name}. ${note}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: dynamic === current }}
            android_ripple={{ color: c.line }}
            key={name}
            onPress={() => {
              choose(dynamic);
              close();
            }}
            style={[
              styles.row,
              styles.choice,
              dynamic === current && { backgroundColor: c.raise },
            ]}
          >
            <View style={styles.flex}>
              <Text style={[styles.label, { color: c.ink }]}>{name}</Text>
              <Text style={[styles.note, { color: c.dim }]}>{note}</Text>
            </View>
            {dynamic === current && <Check color={c.ink} size={20} />}
          </Pressable>
        ))}
      </View>
    </View>
  );
};

const MachineOrder = ({ app }: { readonly app: App }) => {
  const c = useTheme();
  const { items } = useAtomValue(app.listing);
  const selected = useAtomValue(app.filters, ({ from }) => from);
  const { order, setOrder } = useMachineOrder();

  const entries = items.flatMap((item) =>
    item.versions.map((version) => entryOf(item, version))
  );

  const machines = inOrder(machineTabs(entries, selected), order).flatMap(
    ({ from }) => (from === null ? [] : [from])
  );

  return (
    <View>
      <Text style={[styles.note, styles.group, { color: c.dim }]}>
        Machine order
      </Text>
      {machines.length === 0 && (
        <Text style={[styles.note, styles.machine, { color: c.dim }]}>
          Machines appear here once they have sent a file.
        </Text>
      )}
      {machines.map((machine, index) => (
        <View key={machine} style={[styles.row, styles.machine]}>
          <Text
            numberOfLines={1}
            style={[styles.label, styles.flex, { color: c.ink }]}
          >
            {machine}
          </Text>
          <View style={styles.moves}>
            {[
              { Icon: ChevronUp, to: index - 1, way: "up" },
              { Icon: ChevronDown, to: index + 1, way: "down" },
            ].map(({ Icon, to, way }) => {
              const other = machines[to];
              const disabled = other === undefined;

              return (
                <Pressable
                  accessibilityLabel={`Move ${machine} ${way}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled }}
                  android_ripple={{ color: c.line }}
                  disabled={disabled}
                  key={way}
                  onPress={() => {
                    if (other === undefined) {
                      return;
                    }

                    setOrder(swapMachines(order, machines, machine, other));
                    AccessibilityInfo.announceForAccessibility(
                      `${machine}, ${to + 1} of ${machines.length}`
                    );
                  }}
                  style={[styles.icon, disabled && styles.disabled]}
                >
                  <Icon color={c.dim} size={18} strokeWidth={1.75} />
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
};

const SettingsSheet = ({
  app,
  close,
}: {
  readonly app: App;
  readonly close: () => void;
}) => {
  const c = useTheme();
  const { bottom, left, right, top } = useSafeAreaInsets();

  return (
    <Modal
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}
    >
      <View style={[styles.backdrop, { paddingTop: top }]}>
        <Pressable
          accessible={false}
          onPress={close}
          style={[StyleSheet.absoluteFill, styles.scrim]}
        />
        <Animated.View
          entering={rise}
          style={[
            styles.sheet,
            {
              backgroundColor: c.panel,
              borderColor: c.line,
              marginBottom: bottom + 10,
              marginLeft: left + 10,
              marginRight: right + 10,
            },
          ]}
        >
          <View style={styles.row}>
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: c.ink }]}
            >
              Settings
            </Text>
            <Pressable
              accessibilityLabel="Close settings"
              accessibilityRole="button"
              android_ripple={{ color: c.line }}
              onPress={close}
              style={[styles.icon, styles.close]}
            >
              <X color={c.dim} size={20} />
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.groups}
            style={styles.content}
          >
            {hasMaterialYou && <ThemeChoice close={close} />}
            <MachineOrder app={app} />
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

export const SettingsButton = ({ app }: { readonly app: App }) => {
  const c = useTheme();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Pressable
        accessibilityLabel="Settings"
        accessibilityRole="button"
        android_ripple={{ color: c.line }}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={styles.icon}
      >
        <Gear color={c.dim} size={20} strokeWidth={1.75} />
      </Pressable>
      {open && (
        <SettingsSheet
          app={app}
          close={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end" },
  choice: {
    borderRadius: 14,
    minHeight: 64,
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  choices: { gap: 4 },
  close: { marginRight: -14 },
  content: { flexGrow: 0 },
  disabled: { opacity: 0.35 },
  flex: { flex: 1 },
  group: { marginBottom: 6 },
  groups: { gap: 16 },
  icon: {
    alignItems: "center",
    borderRadius: 12,
    height: 48,
    justifyContent: "center",
    overflow: "hidden",
    width: 48,
  },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  machine: { paddingLeft: 12 },
  moves: { flexDirection: "row", marginRight: -6 },
  note: { fontFamily: fonts.regular, fontSize: 14 },
  row: { alignItems: "center", flexDirection: "row", gap: 8 },
  scrim: { backgroundColor: "#000000", opacity: 0.6 },
  sheet: {
    borderRadius: 22,
    borderWidth: 1,
    flexShrink: 1,
    gap: 4,
    margin: 10,
    maxHeight: "90%",
    paddingBottom: 10,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 20, letterSpacing: -0.5 },
});
