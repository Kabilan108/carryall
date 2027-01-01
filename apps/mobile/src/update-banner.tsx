import type { App } from "@carryall/client/state/app";
import type { Installed, Release } from "@carryall/client/state/updates";
import { sizeLabel } from "@carryall/client/view/sizes";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { X } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { gutter } from "./gallery-layout.ts";
import { fonts, useTheme } from "./theme.ts";

interface UpdateBannerProps {
  readonly app: App;
  readonly installed: Installed;
  readonly onUpdate: (release: Release) => void;
}

export const UpdateBanner = ({
  app,
  installed,
  onUpdate,
}: UpdateBannerProps) => {
  const c = useTheme();
  const release = useAtomValue(app.updateFor(installed));
  const dismiss = useAtomSet(app.dismissedUpdate);

  if (release === null) {
    return null;
  }

  const { version, versionCode } = release;

  return (
    <View style={[styles.banner, { backgroundColor: c.panel }]}>
      <View style={styles.text} accessibilityLiveRegion="polite">
        <Text style={[styles.label, { color: c.ink }]}>Update available</Text>
        <Text style={[styles.note, { color: c.dim }]}>
          Build {versionCode}, {sizeLabel(version.size)}
        </Text>
      </View>
      <Pressable
        accessibilityLabel="Update Carryall"
        accessibilityRole="button"
        android_ripple={{ color: c.line }}
        onPress={() => {
          onUpdate(release);
        }}
        style={[styles.action, { backgroundColor: c.raise }]}
      >
        <Text style={[styles.label, { color: c.ink }]}>Update</Text>
      </Pressable>
      <Pressable
        accessibilityLabel="Dismiss update"
        accessibilityRole="button"
        android_ripple={{ color: c.line }}
        onPress={() => {
          dismiss(versionCode);
        }}
        style={styles.action}
      >
        <X color={c.dim} size={20} />
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  action: {
    alignItems: "center",
    borderRadius: 12,
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    overflow: "hidden",
    paddingHorizontal: 14,
  },
  banner: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    marginHorizontal: gutter,
    marginTop: 10,
    paddingLeft: 12,
    paddingVertical: 6,
  },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  note: { fontFamily: fonts.regular, fontSize: 14 },
  text: { flex: 1 },
});
