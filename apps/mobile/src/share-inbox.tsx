import type { App } from "@carryall/client/state/app";
import { newestVersion } from "@carryall/client/view/files";
import { sentLabel, sizeLabel } from "@carryall/client/view/sizes";
import { Alias, UploadTarget } from "@carryall/contracts/domain";
import { reservedAliases } from "@carryall/contracts/routes";
import { useAtomValue } from "@effect/atom-react";
import { Effect, Schema, pipe } from "effect";
import { getDocumentAsync } from "expo-document-picker";
import { ArrowUp, File, Link, Pin, RotateCcw, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Job } from "./job.ts";
import { destination } from "./job.ts";
import { fonts, useTheme } from "./theme.ts";
import { cancel, listJobs, origin, Progress, transfers } from "./transfers.ts";

const [newItem, , updateAlias, newAlias] = UploadTarget.members;

const report = <A, E>(action: Effect.Effect<A, E>, message: string) => {
  Effect.runFork(
    action.pipe(
      Effect.catchCause(() =>
        Effect.sync(() => {
          Alert.alert("Carryall", message);
        })
      )
    )
  );
};

export const pickFiles = () => {
  const pick = Effect.promise(() =>
    getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: false,
      base64: false,
    })
  ).pipe(
    Effect.flatMap((result) =>
      result.canceled
        ? Effect.void
        : Effect.promise(() =>
            transfers.importFiles(result.assets.map((asset) => asset.uri))
          )
    )
  );

  report(
    pick,
    "Couldn’t read these files. Check storage space and file access."
  );
};

const useJobs = () => {
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  useEffect(() => {
    let revision = 0;

    const refresh = () => {
      revision += 1;
      const current = revision;
      report(
        listJobs.pipe(
          Effect.tap((rows) =>
            Effect.sync(() => {
              if (current === revision) {
                setJobs(rows);
              }
            })
          )
        ),
        "Couldn’t read pending uploads."
      );
    };

    const recover = () => {
      refresh();
      report(
        Effect.promise(() => transfers.recover()),
        "Couldn’t restart uploads."
      );
    };

    const change = transfers.addListener("onChange", refresh);

    const progress = transfers.addListener("onProgress", (event) => {
      if (Schema.is(Progress)(event)) {
        setJobs((rows) =>
          rows.map((row) =>
            row.id === event.id ? { ...row, sent: event.sent } : row
          )
        );
      }
    });

    const state = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        recover();
      }
    });

    if (AppState.currentState === "active") {
      recover();
    } else {
      refresh();
    }

    return () => {
      revision += 1;
      change.remove();
      progress.remove();
      state.remove();
    };
  }, []);

  return jobs;
};

const requestNotifications = Effect.gen(function* requestNotifications() {
  const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;

  if (
    Number(Platform.Version) >= 33 &&
    !(yield* Effect.tryPromise(() => PermissionsAndroid.check(permission)))
  ) {
    yield* Effect.tryPromise(() => PermissionsAndroid.request(permission));
  }
});

const useAction = () => {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  const run = <A, E>(action: Effect.Effect<A, E>, message: string) => {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    report(
      action.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            pending.current = false;
            setBusy(false);
          })
        )
      ),
      message
    );
  };

  return { busy, run };
};

const ShareSheet = ({
  app,
  batch,
}: {
  readonly app: App;
  readonly batch: readonly Job[];
}) => {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState("");
  const [kept, setKept] = useState(false);
  const { busy, run } = useAction();
  const [update, setUpdate] = useState(false);
  const { items } = useAtomValue(app.listing);
  const alias = name.trim();
  const existing = items.find((item) => item.alias === alias);
  const canName = batch.length === 1 && batch[0]?.kind === "file";

  const valid =
    alias === "" || (Schema.is(Alias)(alias) && !reservedAliases.has(alias));

  const label = batch.length === 1 ? "Upload" : `Upload ${batch.length} files`;

  const blocked =
    !valid || (existing !== undefined && (!update || existing.kind === "link"));

  const close = () => {
    run(pipe(batch, Effect.forEach(cancel)), "Couldn’t discard this share.");
  };

  const submit = () => {
    if (blocked || busy) {
      return;
    }

    const target =
      alias === ""
        ? newItem.make({})
        : (update ? updateAlias : newAlias).make({ alias: Alias.make(alias) });

    const options = destination({ origin, kept, target });
    run(
      requestNotifications.pipe(
        Effect.ignore,
        Effect.andThen(
          pipe(
            batch,
            Effect.forEach((job: Job) =>
              Effect.promise(() => transfers.enqueue(job.id, options))
            )
          )
        )
      ),
      "Couldn’t start the upload. Try again."
    );
  };

  return (
    <Modal
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={close}
    >
      <KeyboardAvoidingView behavior="padding" style={s.backdrop}>
        <Pressable
          accessibilityLabel="Dismiss share"
          style={StyleSheet.absoluteFill}
          onPress={close}
        />
        <View
          style={[
            s.sheet,
            { backgroundColor: c.panel, paddingBottom: insets.bottom + 16 },
          ]}
        >
          <View style={[s.handle, { backgroundColor: c.line }]} />
          <View style={s.row}>
            <Text style={[s.title, { color: c.ink }]}>Add to Carryall</Text>
            <Pressable
              onPress={close}
              style={s.icon}
              accessibilityRole="button"
              accessibilityLabel="Cancel share"
            >
              <X size={22} color={c.dim} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={s.files}>
            {batch.map((job) => (
              <View style={s.row} key={job.id}>
                {job.kind === "link" ? (
                  <Link color={c.dim} size={20} />
                ) : (
                  <File color={c.dim} size={20} />
                )}
                <Text numberOfLines={2} style={[s.label, { color: c.ink }]}>
                  {job.url ?? job.fileName}
                </Text>
                <Text style={[s.note, { color: c.dim }]}>
                  {sizeLabel(job.size)}
                </Text>
              </View>
            ))}
          </ScrollView>
          {canName && (
            <>
              <TextInput
                style={[s.input, { color: c.ink, backgroundColor: c.well }]}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Alias (optional)"
                accessibilityLabel="Alias"
                placeholderTextColor={c.dim}
                value={name}
                onChangeText={(value) => {
                  setName(value);
                  setUpdate(false);
                }}
              />
              {!valid && (
                <Text style={[s.note, { color: c.red }]}>
                  Choose an available name with up to 63 lowercase letters,
                  digits or hyphens. Start with a letter or digit.
                </Text>
              )}
              {existing !== undefined && (
                <View style={s.row}>
                  <Text style={[s.label, { color: c.ink }]}>
                    {existing.kind === "link"
                      ? "This alias belongs to a link. Choose another."
                      : `Update ${newestVersion(existing).fileName}?`}
                  </Text>
                  {existing.kind !== "link" && (
                    <Switch
                      accessibilityLabel="Update existing alias"
                      value={update}
                      onValueChange={setUpdate}
                      trackColor={{ false: c.line, true: c.dim }}
                      thumbColor={c.ink}
                    />
                  )}
                </View>
              )}
            </>
          )}
          <View style={s.row}>
            <Pin color={c.dim} size={20} />
            <Text style={[s.label, { color: c.ink }]}>Keep</Text>
            <Text style={[s.note, { color: c.dim }]}>
              {kept ? "No expiry" : "14 days"}
            </Text>
            <Switch
              accessibilityLabel="Keep"
              value={kept}
              onValueChange={setKept}
              trackColor={{ false: c.line, true: c.dim }}
              thumbColor={c.ink}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            style={[
              s.button,
              { backgroundColor: c.ink, opacity: blocked || busy ? 0.5 : 1 },
            ]}
            disabled={blocked || busy}
            onPress={submit}
          >
            <ArrowUp size={20} color={c.page} />
            <Text style={[s.buttonText, { color: c.page }]}>
              {update ? "Add a version" : label}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const TransferRow = ({ job }: { readonly job: Job }) => {
  const c = useTheme();
  const { busy, run } = useAction();

  const retry = () => {
    const { options } = job;

    if (options !== undefined) {
      run(
        Effect.promise(() => transfers.enqueue(job.id, options)),
        "Couldn’t retry this upload."
      );
    }
  };

  return (
    <View style={s.row}>
      <View style={s.flex}>
        <Text style={[s.name, { color: c.ink }]} numberOfLines={1}>
          {job.fileName}
        </Text>
        <Text
          style={[s.note, { color: job.state === "failed" ? c.red : c.dim }]}
        >
          {job.problem ??
            (job.state === "queued" ? "Queued" : sentLabel(job.sent, job.size))}
        </Text>
      </View>
      {job.state === "failed" && (
        <Pressable
          style={s.icon}
          disabled={busy}
          onPress={retry}
          accessibilityRole="button"
          accessibilityLabel="Retry upload"
        >
          <RotateCcw color={c.ink} size={20} />
        </Pressable>
      )}
      <Pressable
        style={s.icon}
        disabled={busy}
        onPress={() => {
          run(cancel(job), "Couldn’t cancel this upload.");
        }}
        accessibilityRole="button"
        accessibilityLabel="Cancel upload"
      >
        <X color={c.dim} size={20} />
      </Pressable>
    </View>
  );
};

export const ShareInbox = ({ app }: { readonly app: App }) => {
  const jobs = useJobs();
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const first = jobs.find((job) => job.state === "draft");

  if (first) {
    return (
      <ShareSheet
        key={first.batch}
        batch={jobs.filter(
          (job) => job.batch === first.batch && job.state === "draft"
        )}
        app={app}
      />
    );
  }

  return jobs.length === 0 ? null : (
    <ScrollView
      style={[
        s.queue,
        {
          backgroundColor: c.panel,
          bottom: insets.bottom + 80,
          borderColor: c.line,
        },
      ]}
    >
      {jobs.map((job) => (
        <TransferRow key={job.id} job={job} />
      ))}
    </ScrollView>
  );
};

const s = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0008" },
  sheet: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 22,
    paddingTop: 10,
    gap: 10,
    maxHeight: "90%",
  },
  handle: { width: 38, height: 4, borderRadius: 2, alignSelf: "center" },
  title: { fontFamily: fonts.bold, fontSize: 23, flex: 1, letterSpacing: -0.6 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 },
  icon: {
    alignItems: "center",
    justifyContent: "center",
    width: 44,
    height: 48,
  },
  label: { fontSize: 16, fontFamily: fonts.medium, flex: 1 },
  note: { fontSize: 14, fontFamily: fonts.regular },
  name: { fontSize: 15, fontFamily: fonts.medium },
  files: { flexGrow: 0, maxHeight: 192 },
  input: {
    fontFamily: fonts.regular,
    fontSize: 16,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 50,
  },
  button: {
    borderRadius: 15,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 6,
  },
  buttonText: { fontFamily: fonts.bold, fontSize: 17 },
  queue: {
    position: "absolute",
    left: 12,
    right: 12,
    padding: 12,
    maxHeight: 180,
    borderWidth: 1,
    borderRadius: 18,
    elevation: 4,
  },
});
