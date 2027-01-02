import type { App } from "@carryall/client/state/app";
import type { Release } from "@carryall/client/state/updates";
import { Installed } from "@carryall/client/state/updates";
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

import type { DownloadMode, DownloadRequest } from "./download-request.ts";
import {
  canRetry,
  downloadRequest,
  Progress,
  Result,
  updateRequest,
} from "./download-request.ts";
import { fonts, useTheme } from "./theme.ts";
import { UpdateBanner } from "./update-banner.tsx";

interface Downloads {
  readonly addListener: (
    name: "onProgress",
    listener: (event: typeof Progress.Type) => void
  ) => EventSubscription;
  readonly download: (request: DownloadRequest) => Promise<string>;
  readonly installed: () => Installed;
  readonly openInstallSettings: () => Promise<void>;
  readonly cancel: (id: number) => Promise<void>;
}

const downloads = requireNativeModule<Downloads>("CarryallDownloads");

let nextId = 0;

const problems = {
  invalid: "This file has an invalid name or download address.",
  busy: "Another download is in progress.",
  package:
    "This APK is invalid, or it doesn’t work with this device or the installed app.",
  noApp: "No app on this device can handle this file.",
  mismatch: "The downloaded file didn’t match the selected version. Try again.",
  missing: "This version is no longer available.",
  full: "Free up space on this device and try again.",
  saveFailed:
    "Couldn’t save the file. Check the destination for an empty or incomplete copy before trying again.",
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

const openInstallSettings = () => {
  Effect.runFork(
    Effect.tryPromise(() => downloads.openInstallSettings()).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          Alert.alert(
            "Couldn’t open Settings",
            "In Android Settings, open Install unknown apps and select Carryall."
          );
        })
      )
    )
  );
};

const report = (
  result: typeof Result.Type,
  mode: DownloadRequest["mode"],
  retry: () => void
) => {
  if (result === "done" && mode === "save") {
    ToastAndroid.show("File saved", ToastAndroid.SHORT);
  } else if (result === "permission") {
    const action = mode === "update" ? "Update" : "View";
    Alert.alert(
      "Allow installs from Carryall",
      `In Android Settings, turn on “Allow from this source”. Then return here and tap ${action} again. You can turn the permission off after installation.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Open settings", onPress: openInstallSettings },
      ]
    );
  } else if (result !== "done" && result !== "cancelled") {
    Alert.alert(
      "Carryall",
      problems[result],
      canRetry(result)
        ? [
            { text: "Close", style: "cancel" },
            { text: "Try again", onPress: retry },
          ]
        : undefined
    );
  }
};

const DownloadProgress = ({ pending }: { readonly pending: Pending }) => {
  const c = useTheme();
  const { id, name, bytes, size, stage } = pending;
  const [cancelling, setCancelling] = useState(false);
  const saving = stage === "save";
  const percent = size === 0 ? 0 : Math.round((bytes / size) * 100);
  const label = saving ? "Saving" : "Downloading";

  const stop = () => {
    if (!(saving || cancelling)) {
      setCancelling(true);
      cancel(id);
    }
  };

  return (
    <Modal
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={stop}
    >
      <View style={s.backdrop}>
        <View style={s.scrim} />
        <View
          style={[s.card, { backgroundColor: c.panel, borderColor: c.line }]}
        >
          <Text style={[s.name, { color: c.ink }]} numberOfLines={2}>
            {name}
          </Text>
          <Text
            accessibilityLiveRegion={cancelling ? "polite" : "none"}
            style={[s.label, { color: c.dim }]}
          >
            {cancelling && !saving ? "Cancelling…" : label} ·{" "}
            {sentLabel(bytes, size)}
          </Text>
          <View
            style={[s.track, { backgroundColor: c.line }]}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: percent }}
          >
            <View
              style={[
                s.fill,
                {
                  backgroundColor: c.accent,
                  transform: [{ scaleX: percent / 100 }],
                },
              ]}
            />
          </View>
          {!saving && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel download"
              android_ripple={{ color: c.line }}
              disabled={cancelling}
              onPress={stop}
              style={[s.button, { backgroundColor: c.raise }]}
            >
              <Text style={[s.label, { color: cancelling ? c.dim : c.ink }]}>
                Cancel
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
};

const readInstalled = () => {
  try {
    const installed = downloads.installed();

    return Schema.is(Installed)(installed) ? installed : null;
  } catch {
    return null;
  }
};

export const useDownloads = (app: App) => {
  const { origin } = app;
  const [installed] = useState(readInstalled);
  const active = useRef<number | null>(null);
  const mounted = useRef(false);
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    mounted.current = true;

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
      mounted.current = false;
      subscription.remove();

      if (active.current !== null) {
        cancel(active.current);
        active.current = null;
      }
    };
  }, []);

  const start = useCallback(function attempt(
    requestFor: (id: number) => DownloadRequest
  ) {
    if (!mounted.current || active.current !== null) {
      return;
    }

    nextId += 1;
    const id = nextId;
    const request = requestFor(id);
    active.current = id;
    setPending({
      id,
      name: request.fileName,
      size: request.size,
      bytes: 0,
      stage: "download",
    });

    Effect.runFork(
      Effect.tryPromise(() => downloads.download(request)).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Result)),
        Effect.orElseSucceed(() => "failed" as const),
        Effect.tap((result) =>
          Effect.sync(() => {
            if (active.current !== id) {
              return;
            }

            active.current = null;
            setPending(null);

            report(result, request.mode, () => {
              attempt(requestFor);
            });
          })
        )
      )
    );
  }, []);

  const onAction = useCallback(
    (mode: DownloadMode, entry: Entry) => {
      if (entry.item.kind !== "link") {
        start((id) => downloadRequest(origin, id, mode, entry));
      }
    },
    [origin, start]
  );

  const onUpdate = useCallback(
    (release: Release) => {
      start((id) => updateRequest(origin, id, release));
    },
    [origin, start]
  );

  return {
    onAction,
    update: installed && (
      <UpdateBanner app={app} installed={installed} onUpdate={onUpdate} />
    ),
    overlay: pending && <DownloadProgress key={pending.id} pending={pending} />,
  };
};

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.60)" },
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
  fill: { height: 4, transformOrigin: "left" },
  track: { height: 4, borderRadius: 2, overflow: "hidden" },
  button: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    borderRadius: 14,
    marginTop: 6,
    overflow: "hidden",
  },
});
