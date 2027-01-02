import type { App } from "@carryall/client/state/app";
import { nameOf } from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { filePath } from "@carryall/contracts/routes";
import { useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";
import { View } from "react-native";

import type { drawerPreview } from "./drawer-behavior.ts";
import { Archive } from "./preview-archive.tsx";
import { Media } from "./preview-media.tsx";
import { Picture } from "./preview-picture.tsx";
import { Document } from "./preview-text.tsx";

interface PreviewProps {
  readonly app: App;
  readonly entry: Entry;
  readonly kind: Exclude<ReturnType<typeof drawerPreview>, "none">;
}

const Content = ({ app, entry, kind }: PreviewProps): ReactNode => {
  const { item, version } = entry;

  if (kind === "text") {
    return <Document app={app} entry={entry} />;
  }

  if (kind === "picture" || kind === "pages") {
    return <Picture app={app} entry={entry} />;
  }

  if (kind === "archive") {
    return <Archive app={app} entry={entry} />;
  }

  return (
    <Media
      kind={kind}
      label={nameOf(item, version)}
      uri={app.origin + filePath(version.sha256, version.fileName)}
    />
  );
};

export const Preview = ({ app, entry, kind }: PreviewProps): ReactNode => {
  const { item, version, place } = entry;
  const words = useAtomValue(app.contents, (contents) => contents.search.words);

  return (
    <View
      style={{ flex: 1, overflow: "hidden" }}
      key={JSON.stringify([item.id, version.number, place, words])}
    >
      <Content app={app} entry={entry} kind={kind} />
    </View>
  );
};
