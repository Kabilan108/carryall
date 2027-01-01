import type { FileIcon } from "@carryall/client/view/file-icons";
import { fileIconOf } from "@carryall/client/view/file-icons";
import type { LucideIcon } from "lucide-react";
import {
  Box,
  Database,
  Disc3,
  FileType2,
  Film,
  Mic,
  Smartphone,
} from "lucide-react";
import type { ReactNode } from "react";

import archive from "./file-icons/archive.svg";
import c from "./file-icons/c.svg";
import css from "./file-icons/css.svg";
import file from "./file-icons/file.svg";
import go from "./file-icons/go.svg";
import html from "./file-icons/html.svg";
import image from "./file-icons/image.svg";
import javascript from "./file-icons/javascript.svg";
import json from "./file-icons/json.svg";
import markdown from "./file-icons/markdown.svg";
import python from "./file-icons/python.svg";
import rust from "./file-icons/rust.svg";
import shell from "./file-icons/shell.svg";
import table from "./file-icons/table.svg";
import text from "./file-icons/text.svg";
import typescript from "./file-icons/typescript.svg";
import yaml from "./file-icons/yaml.svg";

const blue = "text-[#69b1ff]";

const green = "text-[#5ecc71]";

const grey = "text-dim";

const orange = "text-[#ffa359]";

const pink = "text-[#ff678d]";

const purple = "text-[#d568ea]";

const red = "text-[#ff6762]";

const teal = "text-[#64d1db]";

const yellow = "text-[#ffd452]";

type Drawing =
  | { readonly color: string; readonly Icon: LucideIcon }
  | { readonly color: string; readonly src: string };

const icons: Readonly<Record<FileIcon, Drawing>> = {
  android: { color: green, Icon: Smartphone },
  archive: { color: orange, src: archive },
  audio: { color: teal, Icon: Mic },
  c: { color: blue, src: c },
  css: { color: purple, src: css },
  database: { color: purple, Icon: Database },
  disk: { color: grey, Icon: Disc3 },
  file: { color: grey, src: file },
  go: { color: teal, src: go },
  html: { color: orange, src: html },
  image: { color: pink, src: image },
  javascript: { color: yellow, src: javascript },
  json: { color: orange, src: json },
  markdown: { color: green, src: markdown },
  model: { color: purple, Icon: Box },
  pdf: { color: red, Icon: FileType2 },
  python: { color: blue, src: python },
  rust: { color: orange, src: rust },
  shell: { color: green, src: shell },
  table: { color: teal, src: table },
  text: { color: grey, src: text },
  typescript: { color: blue, src: typescript },
  video: { color: purple, Icon: Film },
  yaml: { color: red, src: yaml },
};

export const NameIcon = ({ name }: { readonly name: string }): ReactNode => {
  const icon = icons[fileIconOf(name)];

  return "src" in icon ? (
    <span
      aria-hidden
      className={`size-4 shrink-0 bg-current ${icon.color}`}
      style={{ mask: `url("${icon.src}") center / contain no-repeat` }}
    />
  ) : (
    <icon.Icon aria-hidden className={`size-4 shrink-0 ${icon.color}`} />
  );
};
