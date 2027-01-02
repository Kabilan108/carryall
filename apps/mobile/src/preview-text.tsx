import type { App } from "@carryall/client/state/app";
import type { TextFormat } from "@carryall/client/view/files";
import { formatOf } from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { readTable } from "@carryall/client/view/tables";
import type { FoundText, Version } from "@carryall/contracts/domain";
import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { Copy } from "lucide-react-native";
import type { ComponentRef, ReactNode } from "react";
import { useMemo, useRef, useState } from "react";
import { Alert, FlatList, Linking, StyleSheet, Text, View } from "react-native";

import { Action, Loading, Unavailable } from "./preview-controls.tsx";
import type { Chunk } from "./preview-layout.ts";
import { chunkAt, chunksOf, matchCenter } from "./preview-layout.ts";
import type { Block } from "./preview-markdown.ts";
import { readMarkdown } from "./preview-markdown.ts";
import { TableView } from "./preview-table.tsx";
import { fonts, useTheme } from "./theme.ts";

const Partial = (): ReactNode => {
  const theme = useTheme();

  return (
    <Text style={[styles.partial, { color: theme.dim }]}>
      Only part of this file is shown. Download it to read the rest.
    </Text>
  );
};

const openLink = (href: string) => {
  Linking.openURL(href).catch(() => {
    Alert.alert("Couldn’t open this link.");
  });
};

const Paragraph = ({
  block: { continues, indent, quote, heading, spans, table },
}: {
  readonly block: Block;
}): ReactNode => {
  const theme = useTheme();

  if (table) {
    return <TableView inline table={table} />;
  }

  return (
    <Text
      accessibilityRole={heading === undefined ? "text" : "header"}
      selectable
      style={[
        styles.paragraph,
        { marginLeft: Math.min(indent, 6) * 14, color: theme.ink },
        quote && {
          borderLeftWidth: 2,
          borderColor: theme.dim,
          color: theme.dim,
          paddingLeft: 12,
        },
        continues === true && { marginBottom: 0 },
        heading !== undefined && {
          fontFamily: fonts.bold,
          fontSize: Math.max(17, 29 - 3 * heading),
          lineHeight: Math.max(23, 36 - 3 * heading),
        },
      ]}
    >
      {spans.map(({ text, code, href, bold, italic, deleted }, at) => (
        <Text
          key={`${at} ${text.slice(0, 12)}`}
          accessibilityRole={href === undefined ? "text" : "link"}
          onPress={
            href === undefined
              ? undefined
              : () => {
                  openLink(href);
                }
          }
          style={[
            bold === true && { fontFamily: fonts.bold },
            italic === true && styles.italic,
            deleted === true && styles.deleted,
            code === true && [styles.code, { backgroundColor: theme.raise }],
            href === undefined ? null : styles.link,
          ]}
        >
          {text}
        </Text>
      ))}
    </Text>
  );
};

type Passage = Pick<FoundText, "before" | "hit" | "after">;

const Plain = ({
  text,
  found,
  partial,
}: {
  readonly text: string;
  readonly found: Passage | undefined;
  readonly partial: boolean;
}): ReactNode => {
  const theme = useTheme();
  const list = useRef<ComponentRef<typeof FlatList<Chunk>>>(null);
  const target = useRef({ center: 0, height: 0, revealed: false });
  const chunks = useMemo(() => chunksOf(text), [text]);
  const from = found ? found.before.length : 0;
  const to = found ? from + found.hit.length : 0;
  const match = found ? chunkAt(chunks, from) : -1;

  const reveal = () => {
    const { center, height, revealed } = target.current;

    if (revealed || center === 0 || height === 0) {
      return;
    }

    target.current.revealed = true;
    list.current?.scrollToIndex({
      animated: false,
      index: match,
      viewOffset: height / 2 - center,
    });
  };

  return (
    <FlatList
      contentContainerStyle={styles.page}
      data={chunks}
      initialNumToRender={Math.max(4, match + 2)}
      keyExtractor={({ start }) => String(start)}
      ListFooterComponent={partial ? Partial : undefined}
      nestedScrollEnabled
      onLayout={({ nativeEvent }) => {
        target.current.height = nativeEvent.layout.height;
        reveal();
      }}
      onScrollToIndexFailed={() => {
        target.current.revealed = false;
        requestAnimationFrame(reveal);
      }}
      ref={list}
      renderItem={({ index, item }) => {
        const start = Math.max(0, from - item.start);
        const end = Math.max(0, to - item.start);

        return (
          <Text
            onTextLayout={
              index === match
                ? ({ nativeEvent }) => {
                    target.current.center = matchCenter(
                      nativeEvent.lines,
                      start
                    );
                    reveal();
                  }
                : undefined
            }
            selectable
            style={[styles.code, styles.chunk, { color: theme.ink }]}
            textBreakStrategy="simple"
          >
            {item.text.slice(0, start)}
            {end > start && (
              <Text style={{ backgroundColor: theme.ink, color: theme.page }}>
                {item.text.slice(start, end)}
              </Text>
            )}
            {item.text.slice(end)}
          </Text>
        );
      }}
      windowSize={5}
    />
  );
};

interface TextProps {
  readonly app: App;
  readonly text: string;
  readonly found?: Passage;
  readonly partial: boolean;
  readonly format: TextFormat;
  readonly retry?: () => void;
}

const Loaded = ({
  app,
  format,
  partial,
  text,
  found,
  retry,
}: TextProps): ReactNode => {
  const theme = useTheme();
  const [plain, setPlain] = useState(false);
  const copy = useAtomSet(app.copyText);

  const blocks = useMemo(
    () => (format === "markdown" ? readMarkdown(text) : null),
    [format, text]
  );

  const table = useMemo(
    () =>
      format === "csv" || format === "tsv"
        ? readTable(text, format === "csv" ? "," : "\t", !partial)
        : null,
    [format, partial, text]
  );

  const formatted = (blocks !== null && blocks.length > 0) || table !== null;
  const label = table ? "Table" : "Formatted";

  const content = () => {
    if (!plain && table) {
      return <TableView table={table} />;
    }

    if (!plain && blocks !== null && blocks.length > 0) {
      return (
        <FlatList
          contentContainerStyle={styles.page}
          data={blocks}
          keyExtractor={(_, index) => String(index)}
          ListFooterComponent={partial ? Partial : undefined}
          nestedScrollEnabled
          renderItem={({ item }) => <Paragraph block={item} />}
          windowSize={5}
        />
      );
    }

    return <Plain text={text} partial={partial} found={found} />;
  };

  return (
    <>
      <View style={[styles.actions, { borderColor: theme.line }]}>
        {retry && <Action label="Retry full preview" onPress={retry} />}
        {formatted ? (
          <Action
            label={plain ? label : "Plain text"}
            onPress={() => {
              setPlain(!plain);
            }}
          />
        ) : null}
        {(!formatted || plain) && (
          <Action
            icon={Copy}
            label="Copy text"
            onPress={() => {
              copy({ text, partial });
            }}
          />
        )}
      </View>
      {content()}
    </>
  );
};

const Start = ({
  app,
  version,
  format,
}: {
  readonly app: App;
  readonly version: Version;
  readonly format: TextFormat;
}): ReactNode => {
  const atom = app.textPreview(version);
  const result = useAtomValue(atom);
  const retry = useAtomRefresh(atom);

  if (result.waiting || AsyncResult.isInitial(result)) {
    return <Loading />;
  }

  return AsyncResult.isSuccess(result) ? (
    <Loaded
      app={app}
      text={result.value}
      partial={version.size > app.textPreviewBytes}
      format={format}
    />
  ) : (
    <Unavailable retry={retry} />
  );
};

const Around = ({
  app,
  entry: { item, version, match },
}: {
  readonly app: App;
  readonly entry: Entry;
}): ReactNode => {
  const words = useAtomValue(app.contents, ({ search }) => search.words);
  const atom = app.foundText({ id: item.id, number: version.number, words });
  const result = useAtomValue(atom);
  const retry = useAtomRefresh(atom);

  if (result.waiting || AsyncResult.isInitial(result)) {
    return <Loading />;
  }

  if (AsyncResult.isSuccess(result)) {
    const { before, hit, after, partial } = result.value;

    return (
      <Loaded
        app={app}
        text={before + hit + after}
        found={result.value}
        partial={partial}
        format="plain"
      />
    );
  }

  if (!match) {
    return <Unavailable retry={retry} />;
  }

  return (
    <Loaded
      app={app}
      text={match.before + match.hit + match.after}
      found={match}
      partial
      format="plain"
      retry={retry}
    />
  );
};

export const Document = ({
  app,
  entry,
}: {
  readonly app: App;
  readonly entry: Entry;
}): ReactNode => {
  const { item, version, match } = entry;

  if (version.size === 0) {
    return <Unavailable message="This file is empty." />;
  }

  return match?.source === "text" ? (
    <Around app={app} entry={entry} />
  ) : (
    <Start app={app} version={version} format={formatOf(item, version)} />
  );
};

const styles = StyleSheet.create({
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  page: { padding: 12 },
  chunk: { minHeight: 21 },
  code: { fontFamily: "monospace", fontSize: 14, lineHeight: 21 },
  paragraph: {
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 24,
    marginBottom: 12,
  },
  partial: { fontFamily: fonts.regular, fontSize: 14, marginTop: 12 },
  deleted: { textDecorationLine: "line-through" },
  italic: { fontStyle: "italic" },
  link: { textDecorationLine: "underline" },
});
