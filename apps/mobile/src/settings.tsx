import { useAtom } from "@effect/atom-react";
import { Check, Settings as Gear, X } from "lucide-react-native";
import { useState } from "react";
import {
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

import { rise } from "./motion.ts";
import { fonts, usesMaterialYou, useTheme } from "./theme.ts";

const themes = [
  { dynamic: false, name: "Black", note: "Always black, day and night" },
  {
    dynamic: true,
    name: "Material You",
    note: "Your wallpaper colors, in light or dark mode",
  },
];

const SettingsSheet = ({ close }: { readonly close: () => void }) => {
  const c = useTheme();
  const { bottom } = useSafeAreaInsets();
  const [current, choose] = useAtom(usesMaterialYou);

  return (
    <Modal
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}
    >
      <View style={styles.backdrop}>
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
          <ScrollView style={styles.content}>
            <Text style={[styles.note, styles.group, { color: c.dim }]}>
              Theme
            </Text>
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
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

export const SettingsButton = () => {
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
  flex: { flex: 1 },
  group: { marginBottom: 6 },
  icon: {
    alignItems: "center",
    borderRadius: 12,
    height: 48,
    justifyContent: "center",
    overflow: "hidden",
    width: 48,
  },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  note: { fontFamily: fonts.regular, fontSize: 14 },
  row: { alignItems: "center", flexDirection: "row", gap: 8 },
  scrim: { backgroundColor: "#000000", opacity: 0.6 },
  sheet: {
    borderRadius: 22,
    borderWidth: 1,
    gap: 4,
    margin: 10,
    maxHeight: "90%",
    paddingBottom: 10,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 20, letterSpacing: -0.5 },
});
