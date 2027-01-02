import type { Item, Sender, Version } from "@carryall/contracts/domain";
import {
  filePath,
  newestPath,
  pagePath,
  thumbnailPath,
} from "@carryall/contracts/routes";
import { Array, Order } from "effect";

import { plural } from "./days.ts";
import { sizeLabel } from "./sizes.ts";

export type FileType =
  | "android"
  | "archive"
  | "audio"
  | "disk"
  | "file"
  | "folder"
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
  folder: "Folder",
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
    /\.(?:md|markdown|txt|log|json|jsonl|ya?ml|toml|csv|tsv|xml|html?|css|tsx?|jsx?|py|rs|go|nix|sh|sql|ini|conf|diff|patch|lua|svelte|vue)$/iu,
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

  if (version.folder) {
    return "folder";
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
  Array.sort(item.versions, (left: Version, right: Version) =>
    Order.Number(right.number, left.number)
  );

export const newestVersion = (item: Item): Version => {
  let [newest] = item.versions;

  for (const version of item.versions) {
    if (version.number > newest.number) {
      newest = version;
    }
  }

  return newest;
};

export const nameOf = (item: Item, version: Version): string => {
  if (item.kind === "link") {
    return item.name;
  }

  return version.folder
    ? version.fileName.replace(/\.tar\.zst$/u, "")
    : version.fileName;
};

export const hasVersions = (item: Item): boolean =>
  item.versions.length > 1 || item.alias !== null;

export const senderNames: Readonly<Record<Sender, string>> = {
  agent: "Agent",
  you: "You",
};

const twoDigits = (value: number): string => String(value).padStart(2, "0");

export const lengthLabel = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = twoDigits(seconds % 60);

  return hours === 0
    ? `${minutes}:${rest}`
    : `${hours}:${twoDigits(minutes)}:${rest}`;
};

const withLength = (text: string, { seconds }: Version): string =>
  seconds === null ? text : `${text}, ${lengthLabel(seconds)}`;

export const typeLabel = (item: Item, version: Version): string =>
  withLength(typeNames[typeOf(item, version)], version);

export const detailLabel = (item: Item, version: Version): string => {
  if (hasVersions(item)) {
    return withLength(`Version ${version.number}`, version);
  }

  return version.pageCount === null
    ? typeLabel(item, version)
    : plural(version.pageCount, "page");
};

export const sizeOrType = (item: Item, version: Version): string =>
  item.kind === "link" ? "Link" : sizeLabel(version.size);

export const versionAndSize = (item: Item, version: Version): string =>
  withLength(
    hasVersions(item)
      ? `Version ${version.number}, ${sizeLabel(version.size)}`
      : sizeOrType(item, version),
    version
  );

export const downloadLabel = (type: FileType): string => {
  if (type === "android") {
    return "Install";
  }

  return type === "link" ? "Open" : "Download";
};

export const webAddress = (item: Item): string | null =>
  item.kind === "link" && item.url !== null && /^https?:\/\//iu.test(item.url)
    ? item.url
    : null;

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

export const hasContents = (item: Item, version: Version): boolean => {
  const type = typeOf(item, version);

  return type === "archive" || type === "folder";
};

export type TextFormat = "csv" | "markdown" | "plain" | "tsv";

const formats: readonly (readonly [TextFormat, RegExp])[] = [
  ["csv", /\.csv$/iu],
  ["markdown", /\.(?:md|markdown)$/iu],
  ["tsv", /\.tsv$/iu],
];

export const formatOf = (item: Item, version: Version): TextFormat =>
  typeOf(item, version) === "text" && version.size > 0
    ? (formats.find(([, pattern]) => pattern.test(version.fileName))?.[0] ??
      "plain")
    : "plain";

export interface FileLink {
  readonly label: string | null;
  readonly url: string;
  readonly text: string;
}

const shortHost = (origin: string): string => {
  const host = origin.replace(/^https?:\/\//u, "");

  return /^[\d.:[\]]+$/u.test(host) ? host : host.replace(/[.:].*$/u, "");
};

const withoutScheme = (url: string): string =>
  url.replace(/^https?:\/\//iu, "");

export const linksOf = (
  item: Item,
  version: Version,
  origin: string
): readonly [FileLink, ...FileLink[]] => {
  const address = webAddress(item);

  if (address !== null) {
    return [{ label: null, text: withoutScheme(address), url: address }];
  }

  const linkTo = (
    label: string | null,
    path: string,
    shown: string
  ): FileLink => ({
    label,
    text: `${shortHost(origin)}${shown}`,
    url: `${origin}${path}`,
  });

  const exact = filePathOf(version);
  const newest = newestPath(item);
  const shownExact = exact.slice(0, exact.lastIndexOf("/"));

  const shownNewest =
    item.alias === null
      ? newest.replace(/^(?<start>\/i\/.{8}).*(?=\/latest$)/u, "$<start>…")
      : newest;

  return hasVersions(item)
    ? [
        linkTo(`Always version ${version.number}`, exact, shownExact),
        linkTo("Always the newest version", newest, shownNewest),
      ]
    : [linkTo(null, exact, shownExact)];
};

const newestShown = 5;

export const shownVersions = (
  item: Item,
  selected: Version
): readonly Version[] => {
  const versions = newestFirst(item);

  return versions.filter(
    ({ number }, index) => index < newestShown || number === selected.number
  );
};

export const shorten = (name: string, longest: number): string =>
  name.length <= longest
    ? name
    : `${name.slice(0, longest - 9)}…${name.slice(-8)}`;
