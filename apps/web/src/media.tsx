import type { Chosen } from "@carryall/client/state/app";
import { nameOf } from "@carryall/client/view/files";
import { filePath } from "@carryall/contracts/routes";
import type { ReactNode } from "react";

export const Player = ({
  className,
  item,
  kind,
  version,
}: Chosen & {
  readonly className: string;
  readonly kind: "audio" | "video";
}): ReactNode => {
  const source = filePath(version.sha256, version.fileName);

  return kind === "video" ? (
    <video
      aria-label={nameOf(item, version)}
      className={`rounded-md ${className}`}
      controls
      key={source}
      playsInline
      preload="metadata"
      src={source}
    />
  ) : (
    <audio
      aria-label={nameOf(item, version)}
      className={className}
      controls
      key={source}
      preload="metadata"
      src={source}
    />
  );
};
