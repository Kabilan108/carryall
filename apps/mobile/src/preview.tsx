import type { App } from "@carryall/client/state/app";
import {
  hasContents,
  nameOf,
  previewOf,
  webAddress,
} from "@carryall/client/view/files";
import type { Entry } from "@carryall/client/view/listing";
import { filePath } from "@carryall/contracts/routes";
import { useAtomValue } from "@effect/atom-react";
import { File, Globe } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { Archive } from "./preview-archive.tsx";
import { Unavailable } from "./preview-controls.tsx";
import { Media } from "./preview-media.tsx";
import { Picture } from "./preview-picture.tsx";
import { Document } from "./preview-text.tsx";

interface PreviewProps {
  readonly app: App;
  readonly entry: Entry;
}

const Content = ({ app, entry }: PreviewProps): ReactNode => {
  const { item, version } = entry;
  const kind = previewOf(item, version);

  if (kind === "text") {
    return <Document app={app} entry={entry} />;
  }

  if (kind === "picture" || kind === "pages") {
    return <Picture app={app} entry={entry} />;
  }

  if (kind === "audio" || kind === "video") {
    return (
      <Media
        kind={kind}
        label={nameOf(item, version)}
        uri={app.origin + filePath(version.sha256, version.fileName)}
      />
    );
  }

  if (hasContents(item, version)) {
    return <Archive app={app} entry={entry} />;
  }

  const link = webAddress(item);

  return (
    <Unavailable
      icon={link === null ? File : Globe}
      message={link ?? "This file has no preview."}
    />
  );
};

export const Preview = ({ app, entry }: PreviewProps): ReactNode => {
  const { item, version, place } = entry;
  const words = useAtomValue(app.contents, (contents) => contents.search.words);

  return (
    <View
      style={{ flex: 1, overflow: "hidden" }}
      key={JSON.stringify([item.id, version.number, place, words])}
    >
      <Content app={app} entry={entry} />
    </View>
  );
};
