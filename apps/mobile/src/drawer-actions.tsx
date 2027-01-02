import type { App } from "@carryall/client/state/app";
import type { Entry } from "@carryall/client/view/listing";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Effect } from "effect";
import { Download, ExternalLink, Share2, Trash2 } from "lucide-react-native";
import {
  Alert,
  Linking,
  Pressable,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { deletePrompt, linkAddress } from "./drawer-behavior.ts";
import { fonts, useTheme } from "./theme.ts";

export interface ActionProps {
  readonly app: App;
  readonly entry: Entry;
  readonly onAction: (mode: "save" | "open" | "share", entry: Entry) => void;
}

export const Actions = ({ app, entry, onAction }: ActionProps) => {
  const c = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const remove = useAtomSet(app.remove);
  const report = useAtomSet(app.notice);
  const notice = useAtomValue(app.notice);
  const link = entry.item.kind === "link";
  const roomy = width > 370 * fontScale;

  const ask = () => {
    const { title, message, removal } = deletePrompt(entry);

    Alert.alert(
      title,
      message,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            remove(removal);
          },
        },
      ],
      { cancelable: true }
    );
  };

  const act = (mode: "share" | "open") => {
    if (!link) {
      onAction(mode, entry);

      return;
    }

    const url = linkAddress(entry.item);

    if (url === null) {
      report({ tone: "problem", text: "This isn’t a valid web link." });

      return;
    }

    const action =
      mode === "share"
        ? Effect.tryPromise(() => Share.share({ message: url })).pipe(
            Effect.asVoid
          )
        : Effect.tryPromise(() => Linking.openURL(url));

    Effect.runFork(
      action.pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            report({ tone: "problem", text: `Couldn’t ${mode} this link.` });
          })
        )
      )
    );
  };

  return (
    <View
      style={[
        styles.footer,
        { borderColor: c.line, paddingBottom: bottom + 10 },
      ]}
    >
      {notice && (
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={2}
          style={[
            styles.notice,
            { color: notice.tone === "problem" ? c.red : c.ink },
          ]}
        >
          {notice.text}
        </Text>
      )}
      <View style={styles.row}>
        <Pressable
          accessibilityLabel="Delete"
          accessibilityRole="button"
          android_ripple={{ color: c.line }}
          onPress={ask}
          style={[styles.action, { backgroundColor: c.raise }]}
        >
          <Trash2 size={21} color={c.red} />
        </Pressable>
        <Pressable
          accessibilityLabel="Share"
          accessibilityRole="button"
          android_ripple={{ color: c.line }}
          onPress={() => {
            act("share");
          }}
          style={[styles.action, { backgroundColor: c.raise }]}
        >
          <Share2 size={20} color={c.ink} />
        </Pressable>
        <Pressable
          accessibilityLabel={link ? "Open link" : "View"}
          accessibilityRole="button"
          android_ripple={{ color: c.dim }}
          onPress={() => {
            act("open");
          }}
          style={[
            styles.action,
            { flex: 1, backgroundColor: link ? c.accent : c.raise },
          ]}
        >
          {(roomy || link) && (
            <ExternalLink color={link ? c.onAccent : c.ink} size={18} />
          )}
          <Text
            adjustsFontSizeToFit
            numberOfLines={1}
            style={[styles.label, { color: link ? c.onAccent : c.ink }]}
          >
            {link ? "Open link" : "View"}
          </Text>
        </Pressable>
        {!link && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Download"
            android_ripple={{ color: c.dim }}
            onPress={() => {
              onAction("save", entry);
            }}
            style={[styles.action, { flex: 1.55, backgroundColor: c.accent }]}
          >
            {roomy && <Download size={18} color={c.onAccent} />}
            <Text
              adjustsFontSizeToFit
              numberOfLines={1}
              style={[styles.label, { color: c.onAccent }]}
            >
              Download
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  action: {
    minHeight: 50,
    minWidth: 48,
    borderRadius: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 6,
    overflow: "hidden",
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 10,
  },
  label: { fontFamily: fonts.bold, fontSize: 16, flexShrink: 1 },
  notice: { fontFamily: fonts.medium, fontSize: 15, textAlign: "center" },
  row: { flexDirection: "row", gap: 8 },
});
