import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { fonts, useTheme } from "./theme.ts";

export const Action = ({
  disabled = false,
  icon: Icon,
  label,
  onPress,
}: {
  readonly disabled?: boolean;
  readonly icon?: LucideIcon;
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode => {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      android_ripple={{ color: theme.line }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled && { opacity: 0.35 }]}
    >
      {Icon ? (
        <Icon color={theme.ink} size={21} />
      ) : (
        <Text style={[styles.action, { color: theme.ink }]}>{label}</Text>
      )}
    </Pressable>
  );
};

export const Loading = (): ReactNode => {
  const theme = useTheme();

  return (
    <ActivityIndicator
      accessibilityLabel="Loading preview"
      color={theme.ink}
      style={StyleSheet.absoluteFill}
    />
  );
};

export const Unavailable = ({
  icon: Icon,
  message = "Couldn’t load the preview.",
  retry,
}: {
  readonly icon?: LucideIcon;
  readonly message?: string;
  readonly retry?: () => void;
}): ReactNode => {
  const theme = useTheme();

  return (
    <View style={styles.center}>
      {Icon && <Icon size={36} color={theme.dim} strokeWidth={1.5} />}
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.note, { color: theme.dim }]}
      >
        {message}
      </Text>
      {retry && <Action label="Try again" onPress={retry} />}
    </View>
  );
};

const styles = StyleSheet.create({
  action: { fontFamily: fonts.bold, fontSize: 15 },
  button: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 12,
    borderRadius: 12,
    overflow: "hidden",
  },
  center: { alignItems: "center", justifyContent: "center", flex: 1, gap: 6 },
  note: { fontFamily: fonts.regular, fontSize: 15, textAlign: "center" },
});
