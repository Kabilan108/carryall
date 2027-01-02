import type { App } from "@carryall/client/state/app";
import { sentLabel, sizeLabel } from "@carryall/client/view/sizes";
import type { ItemId } from "@carryall/contracts/domain";
import { useAtomValue } from "@effect/atom-react";
import { Effect, Schema } from "effect";
import { getDocumentAsync } from "expo-document-picker";
import {
  ArrowUp,
  File,
  FileText,
  Link,
  Pencil,
  Pin,
  RotateCcw,
  X,
} from "lucide-react-native";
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
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Job } from "./job.ts";
import {
  aliasCheck,
  aliasOwner,
  savedDestination,
  shareOptions,
} from "./job.ts";
import { useBottomInset } from "./keyboard.ts";
import { rise } from "./motion.ts";
import { fonts, useTheme } from "./theme.ts";
import { cancel, listJobs, origin, Progress, transfers } from "./transfers.ts";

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
  const pick = Effect.gen(function* pick() {
    const result = yield* Effect.promise(() =>
      getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: false,
        base64: false,
      })
    );

    if (result.canceled) {
      return;
    }

    const uris = result.assets.map((asset) => asset.uri);

    const imported = yield* Effect.promise(() =>
      transfers.importFiles(uris)
    ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Boolean)));

    if (!imported) {
      Alert.alert(
        "Not enough space",
        "Free up space on this device and choose the files again."
      );
    }
  });

  report(pick, "Couldn’t read these files. Check file access and try again.");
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
            row.attempt === event.attempt ? { ...row, sent: event.sent } : row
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

const sourceIcons = { file: File, text: FileText, link: Link };

const SourceRow = ({ job }: { readonly job: Job }) => {
  const c = useTheme();
  const Icon = sourceIcons[job.kind];

  return (
    <View style={s.row}>
      <View style={[s.badge, { backgroundColor: c.well }]}>
        <Icon size={18} color={c.ink} />
      </View>
      <Text numberOfLines={2} style={[s.label, { color: c.ink }]}>
        {job.url ?? job.fileName}
      </Text>
      {job.kind !== "link" && (
        <Text style={[s.note, { color: c.dim }]}>{sizeLabel(job.size)}</Text>
      )}
    </View>
  );
};

const AliasField = ({
  choices,
  busy,
}: {
  readonly choices: ReturnType<typeof useChoices>;
  readonly busy: boolean;
}) => {
  const c = useTheme();
  const { name, existing, approved, setName, setApproved, options } = choices;

  return (
    <>
      <TextInput
        style={[s.input, { color: c.ink, backgroundColor: c.well }]}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!busy}
        selectionColor={c.selection}
        cursorColor={c.ink}
        placeholder="Alias (optional)"
        accessibilityLabel="Alias"
        placeholderTextColor={c.dim}
        value={name}
        onChangeText={(value) => {
          setName(value);
          setApproved(null);
        }}
      />
      {choices.check !== null && (
        <Text style={[s.note, s.hint, { color: c.dim }]}>{choices.check}</Text>
      )}
      {choices.check === null && existing && (
        <View style={s.row}>
          <View style={s.flex}>
            <Text style={[s.note, { color: c.dim }]} numberOfLines={2}>
              In use by {aliasOwner(existing)}
            </Text>
            <Text style={[s.name, { color: c.ink }]}>
              {existing.kind === "link"
                ? "Choose another alias for this file."
                : "Add a version"}
            </Text>
          </View>
          {existing.kind !== "link" && (
            <Switch
              accessibilityLabel="Update existing alias"
              disabled={busy}
              value={approved === existing.id}
              onValueChange={(selected) => {
                setApproved(selected ? existing.id : null);
              }}
              trackColor={{ false: c.line, true: c.track }}
              thumbColor={c.ink}
            />
          )}
        </View>
      )}
      {choices.check === null && !existing && options === null && (
        <Text style={[s.note, s.hint, { color: c.red }]}>
          {approved === null
            ? "Use up to 63 lowercase letters, digits or hyphens. Start with a letter or digit. Some names are reserved."
            : "This alias changed. Edit the name to choose again."}
        </Text>
      )}
    </>
  );
};

const useChoices = (app: App, first: Job, single: boolean) => {
  const saved = savedDestination(first);

  const [name, setName] = useState<string>(() => {
    if (saved && "alias" in saved.target) {
      return saved.target.alias;
    }

    return saved?.updateAlias ?? "";
  });

  const [kept, setKept] = useState(saved?.kept ?? false);

  const [approved, setApproved] = useState<ItemId | null>(() =>
    saved && "id" in saved.target ? saved.target.id : null
  );

  const listing = useAtomValue(app.listing);
  const canName = single && first.kind === "file";
  const alias = canName ? name.trim() : "";
  const existing = listing.items.find((item) => item.alias === alias);
  const updating = existing?.id === approved;
  const alreadyKept = updating && existing.kept;
  const check = aliasCheck(saved, alias, listing);

  const options =
    check === null
      ? shareOptions(origin, kept, alias, existing, approved)
      : null;

  const changed =
    first.uploadId !== undefined &&
    options !== null &&
    options !== first.options;

  return {
    name,
    setName,
    kept,
    setKept,
    approved,
    setApproved,
    existing,
    canName,
    check,
    alreadyKept,
    options,
    changed,
    updating,
  };
};

const ShareSheet = ({
  app,
  first,
  batch,
  finishEdit,
  onFinished,
}: {
  readonly app: App;
  readonly first: Job;
  readonly batch: readonly Job[];
  readonly finishEdit: () => void;
  readonly onFinished: (batch: string) => void;
}) => {
  const c = useTheme();
  const bottom = useBottomInset();
  const editing = first.state === "failed";
  const { busy, run } = useAction();
  const choices = useChoices(app, first, batch.length === 1);

  const { kept, setKept, canName, alreadyKept, options, changed, updating } =
    choices;

  const finished = Effect.sync(() => {
    if (editing) {
      finishEdit();
    } else {
      onFinished(first.batch);
    }
  });

  const blocked = options === null || busy;
  const track = { false: c.line, true: c.track };

  const close = () => {
    if (busy) {
      return;
    }

    if (editing) {
      finishEdit();
    } else {
      run(
        Effect.promise(() => transfers.discard(first.batch)).pipe(
          Effect.andThen(finished)
        ),
        "Couldn’t discard this share."
      );
    }
  };

  const submit = () => {
    if (options === null || busy) {
      return;
    }

    run(
      requestNotifications.pipe(
        Effect.ignore,
        Effect.andThen(
          Effect.promise(() =>
            transfers.enqueue(
              batch.map((job) => job.id),
              options
            )
          )
        ),
        Effect.andThen(finished)
      ),
      "Couldn’t start the upload. Try again."
    );
  };

  const retrying = editing && first.options === options;
  const label = batch.length === 1 ? "Upload" : `Upload ${batch.length} items`;
  const action = updating ? "Add a version" : label;

  return (
    <Modal
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={close}
    >
      <KeyboardAvoidingView behavior="padding" style={s.backdrop}>
        <Pressable
          accessibilityLabel={editing ? "Close editor" : "Cancel share"}
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: "#000000", opacity: 0.65 },
          ]}
          onPress={close}
          disabled={busy}
        />
        <Animated.View
          entering={rise}
          style={[
            s.sheet,
            {
              backgroundColor: c.panel,
              borderColor: c.line,
              marginBottom: bottom + 10,
            },
          ]}
        >
          <View style={s.row}>
            <Text style={[s.title, { color: c.ink }]}>
              {editing ? "Edit upload" : "Add to Carryall"}
            </Text>
            <Pressable
              android_ripple={{ color: c.line }}
              onPress={close}
              disabled={busy}
              style={[s.icon, s.close]}
              accessibilityRole="button"
              accessibilityLabel={editing ? "Close editor" : "Cancel share"}
            >
              <X size={20} color={c.dim} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={s.content}>
            {batch.map((job) => (
              <SourceRow job={job} key={job.id} />
            ))}
            {first.problem !== undefined && (
              <Text style={[s.note, s.hint, { color: c.red }]}>
                {first.problem}
              </Text>
            )}
            {canName && <AliasField choices={choices} busy={busy} />}
            <View style={s.row}>
              <Pin color={c.dim} size={18} />
              <Text style={[s.label, { color: c.ink }]}>Keep</Text>
              <Text style={[s.note, { color: c.dim }]}>
                {kept || alreadyKept ? "No expiry" : "14 days"}
              </Text>
              <Switch
                accessibilityLabel="Keep"
                disabled={busy || alreadyKept}
                value={kept || alreadyKept}
                onValueChange={setKept}
                trackColor={track}
                thumbColor={c.ink}
              />
            </View>
            {changed && (
              <Text style={[s.note, s.hint, { color: c.dim }]}>
                Changed settings start a new upload. Retry the original to
                resume it.
              </Text>
            )}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            android_ripple={{ color: c.dim }}
            style={[
              s.button,
              { backgroundColor: c.accent, opacity: blocked ? 0.45 : 1 },
            ]}
            disabled={blocked}
            onPress={submit}
          >
            <ArrowUp size={18} color={c.onAccent} />
            <Text style={[s.buttonText, { color: c.onAccent }]}>
              {retrying ? "Retry" : action}
            </Text>
          </Pressable>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const TransferRow = ({
  job,
  edit,
}: {
  readonly job: Job;
  readonly edit: () => void;
}) => {
  const c = useTheme();
  const { busy, run } = useAction();

  const retry = () => {
    const { options } = job;

    if (options !== undefined) {
      run(
        Effect.promise(() => transfers.enqueue([job.id], options)),
        "Couldn’t retry this upload."
      );
    }
  };

  return (
    <View style={s.row}>
      <View style={s.flex}>
        <Text style={[s.name, { color: c.ink }]} numberOfLines={1}>
          {job.url ?? job.fileName}
        </Text>
        <Text
          style={[s.note, { color: job.state === "failed" ? c.red : c.dim }]}
        >
          {job.problem ??
            (job.state === "queued" ? "Queued" : sentLabel(job.sent, job.size))}
        </Text>
        {job.state !== "failed" && job.size > 0 && (
          <View style={[s.track, { backgroundColor: c.line }]}>
            <View
              style={[
                s.fill,
                {
                  backgroundColor: c.accent,
                  transform: [{ scaleX: Math.min(1, job.sent / job.size) }],
                },
              ]}
            />
          </View>
        )}
      </View>
      {job.state === "failed" && savedDestination(job)?.origin === origin && (
        <>
          <Pressable
            android_ripple={{ color: c.line }}
            style={s.icon}
            disabled={busy}
            onPress={edit}
            accessibilityRole="button"
            accessibilityLabel="Edit upload"
          >
            <Pencil color={c.ink} size={18} />
          </Pressable>
          <Pressable
            android_ripple={{ color: c.line }}
            style={s.icon}
            disabled={busy}
            onPress={retry}
            accessibilityRole="button"
            accessibilityLabel="Retry upload"
          >
            <RotateCcw color={c.ink} size={19} />
          </Pressable>
        </>
      )}
      <Pressable
        android_ripple={{ color: c.line }}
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
  const showingDetails = useAtomValue(app.selected, (entry) => entry !== null);
  const [editing, setEditing] = useState<string | null>(null);
  const [finished, setFinished] = useState<string | null>(null);
  const c = useTheme();
  const insets = useSafeAreaInsets();

  const failed = jobs.find(
    (job) => job.id === editing && job.state === "failed"
  );

  const first = failed ?? jobs.find((job) => job.state === "draft");
  const visibleBatch = first?.batch;

  useEffect(() => {
    let frame: number | undefined;

    if (finished !== null && visibleBatch !== finished) {
      frame = requestAnimationFrame(() => {
        setFinished(null);

        if (visibleBatch === undefined) {
          report(
            Effect.promise(() => transfers.returnToSender(finished)),
            "Couldn’t return to the previous app."
          );
        }
      });
    }

    return () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [visibleBatch, finished]);

  if (first) {
    return (
      <ShareSheet
        key={failed?.id ?? first.batch}
        first={first}
        onFinished={setFinished}
        finishEdit={() => {
          setEditing((current) => (current === first.id ? null : current));
        }}
        batch={
          failed
            ? [failed]
            : jobs.filter(
                (job) => job.batch === first.batch && job.state === "draft"
              )
        }
        app={app}
      />
    );
  }

  return showingDetails || jobs.length === 0 ? null : (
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
        <TransferRow
          key={job.id}
          job={job}
          edit={() => {
            setEditing(job.id);
          }}
        />
      ))}
    </ScrollView>
  );
};

const s = StyleSheet.create({
  close: { marginRight: -14 },
  flex: { flex: 1 },
  fill: { height: 3, transformOrigin: "left" },
  track: { borderRadius: 2, height: 3, marginTop: 6, overflow: "hidden" },
  backdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    borderRadius: 22,
    borderWidth: 1,
    margin: 10,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
    gap: 4,
    maxHeight: "90%",
  },
  content: { flexGrow: 0 },
  title: { fontFamily: fonts.bold, fontSize: 20, flex: 1, letterSpacing: -0.5 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
  icon: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    overflow: "hidden",
    width: 48,
    height: 48,
  },
  badge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { fontSize: 16, fontFamily: fonts.medium, flex: 1 },
  note: { fontSize: 14, fontFamily: fonts.regular },
  hint: { marginVertical: 6 },
  name: { fontSize: 15, fontFamily: fonts.medium },
  input: {
    fontFamily: fonts.regular,
    fontSize: 16,
    borderRadius: 12,
    paddingHorizontal: 12,
    marginVertical: 6,
    minHeight: 48,
  },
  button: {
    borderRadius: 14,
    marginTop: 4,
    minHeight: 50,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 6,
  },
  buttonText: { fontFamily: fonts.bold, fontSize: 16 },
  queue: {
    position: "absolute",
    left: 12,
    right: 12,
    paddingLeft: 14,
    paddingRight: 4,
    paddingVertical: 6,
    maxHeight: 180,
    borderWidth: 1,
    borderRadius: 18,
    elevation: 4,
  },
});
