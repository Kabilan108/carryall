import type { App } from "@carryall/client/state/app";
import type { Entry } from "@carryall/client/view/listing";
import { sentLabel } from "@carryall/client/view/sizes";
import { Effect, Schema } from "effect";
import type { EventSubscription } from "expo";
import { requireNativeModule } from "expo";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";

import type { DownloadMode } from "./download-request.ts";
import { downloadRequest, Progress, Result } from "./download-request.ts";
import { fonts, useTheme } from "./theme.ts";

interface Downloads {
  readonly addListener: (
    name: "onProgress",
    listener: (event: typeof Progress.Type) => void
  ) => EventSubscription;
  readonly download: (
    request: ReturnType<typeof downloadRequest>
  ) => Promise<string>;
  readonly cancel: (id: number) => Promise<void>;
}

const downloads = requireNativeModule<Downloads>("CarryallDownloads");

const problems = {
  invalid: "This file has an invalid name or download address.",
  busy: "Another download is in progress.",
  package: "You can save or share APK files. Carryall can’t open them yet.",
  noApp: "No app on this device can handle this file.",
  mismatch: "The downloaded file didn’t match the selected version. Try again.",
  missing: "This version is no longer available.",
  full: "Free up space on this device and try again.",
  saveFailed: "Couldn’t save the file. Check storage space and file access.",
  failed: "Couldn’t download this file. Check your connection and try again.",
};

interface Pending extends Schema.Schema.Type<typeof Progress> {
  readonly name: string;
  readonly size: number;
}

const cancel = (id: number) => {
  Effect.runFork(
    Effect.tryPromise(() => downloads.cancel(id)).pipe(Effect.ignore)
  );
};

const DownloadProgress = ({ pending }: { readonly pending: Pending }) => {
  const c = useTheme();
  const { id, name, bytes, size, stage } = pending;
  const saving = stage === "save";
  const percent = size === 0 ? 0 : Math.round((bytes / size) * 100);

  const stop = () => {
    if (!saving) {
      cancel(id);
    }
  };

  return (
    <Modal transparent animationType="fade" onRequestClose={stop}>
      <View style={s.backdrop}>
        <View style={[s.scrim, { backgroundColor: c.page }]} />
        <View
          style={[s.card, { backgroundColor: c.panel, borderColor: c.line }]}
        >
          <Text style={[s.name, { color: c.ink }]} numberOfLines={2}>
            {name}
          </Text>
          <Text style={[s.label, { color: c.dim }]}>
            {saving ? "Saving" : "Downloading"} · {sentLabel(bytes, size)}
          </Text>
          <View
            style={[s.track, { backgroundColor: c.well }]}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: percent }}
          >
            <View
              style={{
                backgroundColor: c.ink,
                width: `${percent}%`,
                height: 4,
              }}
            />
          </View>
          {!saving && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel download"
              onPress={stop}
              style={[s.button, { backgroundColor: c.raise }]}
            >
              <Text style={[s.label, { color: c.ink }]}>Cancel</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
};

export const useDownloads = ({ origin }: App) => {
  const active = useRef<number | null>(null);
  const next = useRef(0);
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    const subscription = downloads.addListener("onProgress", (event) => {
      if (Schema.is(Progress)(event)) {
        setPending((current) =>
          current?.id === event.id && event.bytes <= current.size
            ? { ...current, ...event }
            : current
        );
      }
    });

    return () => {
      subscription.remove();

      if (active.current !== null) {
        cancel(active.current);
        active.current = null;
      }
    };
  }, []);

  const onAction = useCallback(
    (mode: DownloadMode, entry: Entry) => {
      if (active.current !== null || entry.item.kind === "link") {
        return;
      }

      next.current += 1;
      const id = next.current;
      active.current = id;
      setPending({
        id,
        name: entry.version.fileName,
        size: entry.version.size,
        bytes: 0,
        stage: "download",
      });

      Effect.runFork(
        Effect.tryPromise(() =>
          downloads.download(downloadRequest(origin, id, mode, entry))
        ).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Result)),
          Effect.orElseSucceed(() => "failed" as const),
          Effect.tap((result) =>
            Effect.sync(() => {
              if (active.current !== id) {
                return;
              }

              active.current = null;
              setPending(null);

              if (result === "done" && mode === "save") {
                ToastAndroid.show("File saved", ToastAndroid.SHORT);
              } else if (result !== "done" && result !== "cancelled") {
                Alert.alert("Carryall", problems[result]);
              }
            })
          )
        )
      );
    },
    [origin]
  );

  return {
    onAction,
    overlay: pending && <DownloadProgress pending={pending} />,
  };
};

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  scrim: { ...StyleSheet.absoluteFill, opacity: 0.6 },
  card: {
    width: "100%",
    maxWidth: 380,
    borderWidth: 1,
    borderRadius: 22,
    padding: 20,
    gap: 12,
  },
  name: { fontFamily: fonts.bold, fontSize: 19 },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  track: { height: 4, borderRadius: 2, overflow: "hidden" },
  button: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    borderRadius: 14,
    marginTop: 6,
  },
});
