import type { App } from "@carryall/client/state/app";
import { noFilters } from "@carryall/client/view/listing";
import {
  useAtom,
  useAtomMount,
  useAtomRefresh,
  useAtomSet,
  useAtomValue,
} from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { Files as FilesIcon, Pin, Search } from "lucide-react-native";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  I18nManager,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { Filters, Header, SearchBar } from "./gallery-controls.tsx";
import { Files } from "./gallery-grid.tsx";
import { gutter } from "./gallery-layout.ts";
import { inOrder } from "./machine-order-list.ts";
import { useMachineOrder } from "./machine-order.ts";
import { swipeStep } from "./machine-swipe.ts";
import { fonts, useTheme } from "./theme.ts";

const Trouble = ({
  message,
  note,
  onRetry,
}: {
  readonly message: string;
  readonly note: string;
  readonly onRetry: () => void;
}) => {
  const c = useTheme();

  return (
    <View style={[styles.trouble, { backgroundColor: c.panel }]}>
      <View style={styles.flex} accessibilityLiveRegion="polite">
        <Text style={[styles.label, { color: c.red }]}>{message}</Text>
        {note !== "" && (
          <Text style={[styles.note, { color: c.dim }]}>{note}</Text>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={styles.action}
      >
        <Text style={[styles.label, { color: c.ink }]}>Try now</Text>
      </Pressable>
    </View>
  );
};

const Empty = ({ app }: { readonly app: App }) => {
  const c = useTheme();
  const [filters, setFilters] = useAtom(app.filters);
  const { search } = useAtomValue(app.contents);
  const { kept } = filters;
  const filtered = filters.from !== null || filters.addedBy !== null;
  const searching = search.words !== "";
  const Icon = kept ? Pin : FilesIcon;
  let title = kept ? "No kept files" : "Nothing here yet";

  let note = kept
    ? "Turn on Keep to save a file until you delete it."
    : "Add a file here or share it to Carryall from another app.";

  if (searching || filtered) {
    title = searching
      ? `Nothing found for “${search.words}”`
      : "No files match these filters";
    note = "";
  }

  return (
    <ScrollView
      contentContainerStyle={styles.empty}
      keyboardShouldPersistTaps="handled"
    >
      {searching || filtered ? (
        <Search color={c.dim} size={28} />
      ) : (
        <Icon color={c.dim} size={28} />
      )}
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.title, { color: c.ink }]}
      >
        {title}
      </Text>
      {note !== "" && (
        <Text style={[styles.hint, { color: c.dim }]}>{note}</Text>
      )}
      {(filtered || (searching && kept)) && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setFilters(noFilters);
          }}
          style={[styles.action, { backgroundColor: c.raise }]}
        >
          <Text style={[styles.label, { color: c.ink }]}>Clear filters</Text>
        </Pressable>
      )}
    </ScrollView>
  );
};

const GalleryBody = ({ app }: { readonly app: App }) => {
  const c = useTheme();
  const { problem, revision } = useAtomValue(app.listing);
  const { search } = useAtomValue(app.contents);
  const { total } = useAtomValue(app.onScreen);
  const busy = useAtomValue(app.searchAnswer, AsyncResult.isWaiting);
  const retry = useAtomSet(app.retry);
  const retrySearch = useAtomRefresh(app.searchAnswer);
  const failed = search.failed && !busy;
  const loading = revision === null || search.pending;

  return (
    <View style={styles.flex}>
      {problem !== null && (
        <Trouble
          message={problem}
          note={
            revision === null
              ? "Trying again every few seconds."
              : "The list may be out of date."
          }
          onRetry={() => {
            retry();
          }}
        />
      )}
      {failed && revision !== null && (
        <Trouble
          message="Search failed"
          note={total > 0 ? "Results may be out of date." : ""}
          onRetry={retrySearch}
        />
      )}
      {total > 0 && <Files app={app} />}
      {total === 0 && !failed && !loading && <Empty app={app} />}
      {total === 0 && !failed && loading && problem === null && (
        <View style={styles.empty}>
          <ActivityIndicator
            accessibilityLabel={
              revision === null ? "Loading files" : "Searching"
            }
            color={c.ink}
          />
        </View>
      )}
    </View>
  );
};

interface GalleryProps {
  readonly app: App;
  readonly onAdd: () => void;
  readonly update?: ReactNode;
}

export const Gallery = ({ app, onAdd, update }: GalleryProps): ReactNode => {
  const c = useTheme();
  const { top, left, right } = useSafeAreaInsets();
  const [height, setHeight] = useState(Number.POSITIVE_INFINITY);
  const notice = useAtomValue(app.notice);
  const open = useAtomValue(app.selected, (entry) => entry !== null);
  const setActive = useAtomSet(app.active);
  const setFilters = useAtomSet(app.filters);
  const { order } = useMachineOrder();
  const { tabs, filters, waiting } = useAtomValue(app.onScreen);
  const machines = useMemo(() => inOrder(tabs, order), [tabs, order]);

  const move = (step: number) => {
    const index = machines.findIndex(({ from }) => from === filters.from);
    const next = machines[index + (I18nManager.isRTL ? -step : step)];

    if (index !== -1 && next) {
      setFilters({ ...filters, from: next.from });
    }
  };

  const swipe = usePanGesture({
    activeOffsetX: [-22, 22],
    failOffsetY: [-16, 16],
    maxPointers: 1,
    enabled: !waiting && !open && height >= 220 && machines.length > 1,
    onDeactivate: ({ canceled, translationX, translationY, velocityX }) => {
      "worklet";
      const step = swipeStep(translationX, translationY, velocityX);

      if (!canceled && step !== 0) {
        scheduleOnRN(move, step);
      }
    },
  });

  useAtomMount(app.polling);
  useAtomMount(app.noticeExpiry);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setActive(state === "active");
    });

    setActive(AppState.currentState === "active");

    return () => {
      subscription.remove();
      setActive(false);
    };
  }, [setActive]);

  return (
    <KeyboardAvoidingView
      behavior="padding"
      importantForAccessibility={open ? "no-hide-descendants" : "auto"}
      style={[
        styles.flex,
        {
          paddingTop: top,
          paddingLeft: left,
          paddingRight: right,
          backgroundColor: c.page,
        },
      ]}
    >
      <View
        style={styles.flex}
        onLayout={({ nativeEvent }) => {
          setHeight(nativeEvent.layout.height);
        }}
      >
        {height >= 160 && <Header app={app} />}
        {height >= 220 && <Filters app={app} tabs={machines} />}
        {height >= 300 && update}
        {notice && !open && (
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={2}
            style={[
              styles.message,
              { color: notice.tone === "problem" ? c.red : c.ink },
            ]}
          >
            {notice.text}
          </Text>
        )}
        <GestureDetector gesture={swipe}>
          <View collapsable={false} style={styles.flex}>
            <GalleryBody app={app} />
          </View>
        </GestureDetector>
      </View>
      <SearchBar app={app} onAdd={onAdd} />
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  action: {
    alignItems: "center",
    borderRadius: 12,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 14,
  },
  empty: {
    alignItems: "center",
    flexGrow: 1,
    gap: 10,
    justifyContent: "center",
    padding: 28,
  },
  flex: { flex: 1 },
  hint: {
    fontFamily: fonts.regular,
    fontSize: 15,
    maxWidth: 270,
    textAlign: "center",
  },
  label: { fontFamily: fonts.medium, fontSize: 16 },
  message: {
    fontFamily: fonts.medium,
    fontSize: 15,
    paddingTop: 8,
    paddingHorizontal: gutter,
  },
  note: { fontFamily: fonts.regular, fontSize: 14 },
  title: { fontFamily: fonts.bold, fontSize: 19, textAlign: "center" },
  trouble: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 6,
    marginHorizontal: gutter,
    marginTop: 10,
    paddingLeft: 12,
    paddingVertical: 8,
  },
});
