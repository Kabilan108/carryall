import type { Item, Sender, Sha256, Version } from "@carryall/contracts/domain";
import {
  filePath,
  itemPath,
  newestPath,
  pagePath,
  thumbnailPath,
} from "@carryall/contracts/routes";

import { plural } from "./days.ts";
import { sizeLabel } from "./sizes.ts";

export type FileType =
  | "android"
  | "archive"
  | "audio"
  | "disk"
  | "file"
  | "image"
  | "link"
  | "model"
  | "pdf"
  | "text"
  | "video";

export const typeNames: Readonly<Record<FileType, string>> = {
  android: "Android app",
  archive: "Archive",
  audio: "Recording",
  disk: "Disk image",
  file: "File",
  image: "Image",
  link: "Web page",
  model: "3D model",
  pdf: "PDF",
  text: "Text",
  video: "Video",
};

const byExtension: readonly (readonly [FileType, RegExp])[] = [
  ["android", /\.(?:apk|aab|apks)$/iu],
  ["archive", /\.(?:zip|tar|gz|tgz|zst|xz|bz2|7z|rar)$/iu],
  ["disk", /\.(?:iso|img|dmg|qcow2)$/iu],
  ["model", /\.(?:stl|3mf|obj|step|stp|glb|gltf|blend)$/iu],
  [
    "text",
    /\.(?:md|txt|log|json|jsonl|ya?ml|toml|csv|tsv|xml|html?|css|tsx?|jsx?|py|rs|go|nix|sh|sql|ini|conf|diff|patch|lua|svelte|vue)$/iu,
  ],
];

const byMediaType: readonly (readonly [FileType, RegExp])[] = [
  ["pdf", /^application\/pdf\b/u],
  ["image", /^image\//u],
  ["audio", /^audio\//u],
  ["video", /^video\//u],
];

export const typeOf = (item: Item, version: Version): FileType => {
  if (item.kind === "link") {
    return "link";
  }

  if (item.kind === "text") {
    return "text";
  }

  const known =
    byMediaType.find(([, pattern]) => pattern.test(version.mediaType)) ??
    byExtension.find(([, pattern]) => pattern.test(version.fileName));

  return (
    known?.[0] ?? (version.mediaType.startsWith("text/") ? "text" : "file")
  );
};

export const newestFirst = (item: Item): readonly Version[] =>
  item.versions.toSorted((left, right) => right.number - left.number);

export const newestVersion = (item: Item): Version => {
  let [newest] = item.versions;

  for (const version of item.versions) {
    if (version.number > newest.number) {
      newest = version;
    }
  }

  return newest;
};

export const nameOf = (item: Item, version: Version): string =>
  item.kind === "link" ? item.name : version.fileName;

export const hasVersions = (item: Item): boolean =>
  item.versions.length > 1 || item.alias !== null;

export const senderNames: Readonly<Record<Sender, string>> = {
  agent: "Agent",
  you: "You",
};

export const detailLabel = (item: Item, version: Version): string => {
  if (hasVersions(item)) {
    return `Version ${version.number}`;
  }

  return version.pageCount === null
    ? typeNames[typeOf(item, version)]
    : plural(version.pageCount, "page");
};

export const sizeOrType = (item: Item, version: Version): string =>
  item.kind === "link" ? "Link" : sizeLabel(version.size);

export const versionAndSize = (item: Item, version: Version): string =>
  hasVersions(item)
    ? `Version ${version.number}, ${sizeLabel(version.size)}`
    : sizeOrType(item, version);

export const downloadLabel = (type: FileType): string => {
  if (type === "android") {
    return "Install";
  }

  return type === "link" ? "Open" : "Download";
};

export const webAddress = (item: Item): string | null =>
  item.url !== null && /^https?:\/\//iu.test(item.url) ? item.url : null;

const drawableImage = /^image\/(?:png|jpeg|gif|webp|avif|bmp)\b/u;

const smallImageBytes = 4_000_000;

const filePathOf = (version: Version): string =>
  filePath(version.sha256, version.fileName);

export const thumbnailOf = (item: Item, version: Version): string | null => {
  if (version.thumbnail === "ready") {
    return thumbnailPath(item.id, version.number);
  }

  return drawableImage.test(version.mediaType) &&
    version.size <= smallImageBytes
    ? filePathOf(version)
    : null;
};

export const pictureOf = (
  item: Item,
  version: Version,
  page: number | null
): string | null => {
  if (typeOf(item, version) === "pdf") {
    return pagePath(item.id, version.number, page ?? 1);
  }

  return drawableImage.test(version.mediaType)
    ? filePathOf(version)
    : thumbnailOf(item, version);
};

export type Preview = "audio" | "none" | "pages" | "picture" | "text" | "video";

export const previewOf = (item: Item, version: Version): Preview => {
  const type = typeOf(item, version);

  if (type === "pdf") {
    return version.pageCount === null ? "none" : "pages";
  }

  if (type === "image") {
    return pictureOf(item, version, null) === null ? "none" : "picture";
  }

  return type === "audio" || type === "video" || type === "text"
    ? type
    : "none";
};

export interface FileLink {
  readonly label: string;
  readonly url: string;
  readonly text: string;
}

const shortHost = (origin: string): string => {
  const host = origin.replace(/^https?:\/\//u, "");

  return /^[\d.:[\]]+$/u.test(host) ? host : host.replace(/[.:].*$/u, "");
};

const versionLink = (
  origin: string,
  sha256: Sha256,
  fileName: string,
  label: string
): FileLink => ({
  label,
  text: `${shortHost(origin)}/f/${sha256.slice(0, 8)}…`,
  url: `${origin}${filePath(sha256, fileName)}`,
});

const newestLink = (origin: string, item: Item): FileLink => ({
  label: "Always the newest version",
  text: `${shortHost(origin)}${
    item.alias === null
      ? `${itemPath(item.id).slice(0, 11)}…/latest`
      : newestPath(item)
  }`,
  url: `${origin}${newestPath(item)}`,
});

export const linksOf = (
  item: Item,
  version: Version,
  origin: string
): readonly [FileLink, ...FileLink[]] => {
  const address = webAddress(item);

  if (address !== null) {
    return [
      {
        label: "Web address",
        text: address.replace(/^https?:\/\//iu, ""),
        url: address,
      },
    ];
  }

  const exact = versionLink(
    origin,
    version.sha256,
    version.fileName,
    hasVersions(item) ? `Always version ${version.number}` : "Link"
  );

  return hasVersions(item) ? [exact, newestLink(origin, item)] : [exact];
};

export const shorten = (name: string, longest: number): string =>
  name.length <= longest
    ? name
    : `${name.slice(0, longest - 9)}…${name.slice(-8)}`;
