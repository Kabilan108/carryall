import type { FileType } from "@carryall/client/view/files";
import type { LucideIcon } from "lucide-react";
import {
  Box,
  Disc3,
  File,
  FileArchive,
  FileText,
  Film,
  Folder,
  Globe,
  Image,
  Mic,
  NotebookText,
  Smartphone,
} from "lucide-react";
import type { ReactNode } from "react";

const icons: Readonly<Record<FileType, LucideIcon>> = {
  android: Smartphone,
  archive: FileArchive,
  audio: Mic,
  disk: Disc3,
  file: File,
  folder: Folder,
  image: Image,
  link: Globe,
  model: Box,
  pdf: NotebookText,
  text: FileText,
  video: Film,
};

export const TypeIcon = ({ type }: { readonly type: FileType }): ReactNode => {
  const Icon = icons[type];

  return (
    <span className="text-dim grid size-full place-items-center">
      <Icon
        aria-hidden
        className="h-[42%] max-h-16 w-auto"
        strokeWidth={1.25}
      />
    </span>
  );
};
