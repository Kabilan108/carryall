import type { Region, Size } from "@carryall/client/view/crop";
import { cropAround } from "@carryall/client/view/crop";
import { pictureOf, thumbnailOf, typeOf } from "@carryall/client/view/files";
import { hasSheet } from "@carryall/client/view/sheets";
import type { Item, Match, Version } from "@carryall/contracts/domain";
import type { ReactNode } from "react";
import { useState } from "react";

import { useSize } from "./hooks.ts";
import { TextSheet } from "./sheet.tsx";
import { TypeIcon } from "./type-icon.tsx";

const tallest = 1.9;

export const isTall = ({
  naturalHeight,
  naturalWidth,
}: HTMLImageElement): boolean => naturalHeight > naturalWidth * tallest;

export const Picture = ({
  className,
  imageClassName = "size-full object-cover",
  item,
  version,
}: {
  readonly className: string;
  readonly imageClassName?: string;
  readonly item: Item;
  readonly version: Version;
}): ReactNode => {
  const [tall, setTall] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const path = thumbnailOf(item, version);
  const type = typeOf(item, version);
  const isPage = type === "pdf" || type === "text";

  if (hasSheet(item, version)) {
    return <TextSheet className={className} match={null} version={version} />;
  }

  return (
    <span
      className={`bg-well block shrink-0 overflow-hidden rounded-md ${className}`}
    >
      {path === null || path === broken ? (
        <TypeIcon type={type} />
      ) : (
        <img
          alt=""
          className={`${imageClassName} ${isPage || tall ? "object-top" : ""}`}
          decoding="async"
          draggable={false}
          loading="lazy"
          onError={() => {
            setBroken(path);
          }}
          onLoad={({ currentTarget }) => {
            setTall(isTall(currentTarget));
          }}
          src={path}
        />
      )}
    </span>
  );
};

const percent = (fraction: number): string =>
  `${Math.round(fraction * 10_000) / 100}%`;

export const Highlight = ({ box }: { readonly box: Region }): ReactNode => (
  <span
    className="ring-mark absolute rounded-[3px] ring-2"
    data-highlight
    style={{
      height: percent(box.height),
      left: percent(box.x),
      top: percent(box.y),
      width: percent(box.width),
    }}
  >
    <span className="bg-mark absolute inset-0 mix-blend-multiply" />
  </span>
);

export const Cropped = ({
  box,
  frame,
  hitHeight,
  onLoad,
  picture,
  src,
}: {
  readonly box: Region;
  readonly frame: Size | null;
  readonly hitHeight: number;
  readonly onLoad: (picture: Size) => void;
  readonly picture: Size | null;
  readonly src: string;
}): ReactNode => (
  <span
    className={`absolute block ${frame && picture ? "" : "opacity-0"}`}
    style={
      frame && picture ? cropAround(picture, frame, box, hitHeight) : undefined
    }
  >
    <img
      alt=""
      className="block size-full max-w-none"
      draggable={false}
      onLoad={({ currentTarget }) => {
        onLoad({
          height: currentTarget.naturalHeight,
          width: currentTarget.naturalWidth,
        });
      }}
      src={src}
    />
    <Highlight box={box} />
  </span>
);

const CropFrame = ({
  box,
  className,
  hitHeight,
  src,
}: {
  readonly box: Region;
  readonly className: string;
  readonly hitHeight: number;
  readonly src: string;
}): ReactNode => {
  const [ref, frame] = useSize();
  const [picture, setPicture] = useState<Size | null>(null);

  return (
    <span
      className={`bg-well relative block shrink-0 overflow-hidden rounded-md ${className}`}
      ref={ref}
    >
      <Cropped
        box={box}
        frame={frame}
        hitHeight={hitHeight}
        onLoad={setPicture}
        picture={picture}
        src={src}
      />
    </span>
  );
};

export const MatchPicture = ({
  className,
  hitHeight,
  item,
  match,
  version,
}: {
  readonly className: string;
  readonly hitHeight: number;
  readonly item: Item;
  readonly match: Match | null;
  readonly version: Version;
}): ReactNode => {
  const src = match?.box ? pictureOf(item, version, match.page) : null;

  if (hasSheet(item, version)) {
    return <TextSheet className={className} match={match} version={version} />;
  }

  return src !== null && match?.box ? (
    <CropFrame
      box={match.box}
      className={className}
      hitHeight={hitHeight}
      key={src}
      src={src}
    />
  ) : (
    <Picture className={className} item={item} version={version} />
  );
};
