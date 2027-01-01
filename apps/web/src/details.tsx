import type { Chosen } from "@carryall/client/state/app";
import { timeAgo } from "@carryall/client/view/days";
import { keepNote } from "@carryall/client/view/expiry";
import type { FileLink } from "@carryall/client/view/files";
import {
  downloadLabel,
  linksOf,
  nameOf,
  typeOf,
  webAddress,
} from "@carryall/client/view/files";
import type { ItemId, Version } from "@carryall/contracts/domain";
import { filePath } from "@carryall/contracts/routes";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { Copy, Download, ExternalLink, QrCode, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { encode } from "uqr";

import { dialogBox, Modal, primary, quiet } from "./controls.tsx";
import { useApp } from "./hooks.ts";

export const useTimeAgo = (): ((at: number) => string) => {
  const { now, place } = useApp();
  const current = useAtomValue(now);

  return (at) => timeAgo(place, at, current);
};

export const FileAnchor = ({
  children,
  className,
  item,
  version,
}: Chosen & {
  readonly children: ReactNode;
  readonly className: string;
}): ReactNode => {
  const address = webAddress(item);

  return address === null ? (
    <a
      className={className}
      download={version.fileName}
      href={filePath(version.sha256, version.fileName)}
      key={version.sha256}
    >
      {children}
    </a>
  ) : (
    <a
      className={className}
      href={address}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
    </a>
  );
};

export const DownloadButton = ({
  className,
  item,
  label,
  version,
}: Chosen & {
  readonly className: string;
  readonly label?: string;
}): ReactNode => {
  const isLink = webAddress(item) !== null;
  const Icon = isLink ? ExternalLink : Download;

  return (
    <FileAnchor
      className={`${primary} ${className}`}
      item={item}
      version={version}
    >
      <Icon aria-hidden className="size-[18px]" />
      {isLink ? "Open" : (label ?? downloadLabel(typeOf(item, version)))}
    </FileAnchor>
  );
};

const encodeQr = Option.liftThrowable((text: string) =>
  encode(text, { border: 2 })
);

export const QrImage = ({ text }: { readonly text: string }): ReactNode => {
  const code = encodeQr(text);

  if (Option.isNone(code)) {
    return <p>This link is too long for a QR code.</p>;
  }

  const { data, size } = code.value;

  const path = data
    .flatMap((row, y) =>
      row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))
    )
    .join("");

  return (
    <>
      <svg
        aria-label="QR code for this link"
        className="size-28 shrink-0 rounded-md bg-white [shape-rendering:crispEdges]"
        role="img"
        viewBox={`0 0 ${size} ${size}`}
      >
        <path d={path} fill="#000" />
      </svg>
      <p>Scan with another of your devices to open this link.</p>
    </>
  );
};

const LinkRow = ({
  link,
  onCopy,
}: {
  readonly link: FileLink;
  readonly onCopy: (url: string) => void;
}): ReactNode => (
  <button
    aria-label={link.label === null ? "Copy link" : `Copy link: ${link.label}`}
    className="bg-raise text-dim hover:text-ink flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 text-left hover:bg-[#30333a] max-[700px]:min-h-14"
    onClick={() => {
      onCopy(link.url);
    }}
    title={link.url}
    type="button"
  >
    <span className="grid min-w-0">
      {link.label !== null && (
        <small className="text-note text-dim">{link.label}</small>
      )}
      <span className="text-ink font-medium wrap-anywhere">{link.text}</span>
    </span>
    <Copy aria-hidden className="size-[18px] shrink-0" />
  </button>
);

export const Links = ({ item, version }: Chosen): ReactNode => {
  const { copyLink, origin } = useApp();
  const copy = useAtomSet(copyLink);
  const [showsCode, setShowsCode] = useState(false);
  const [first, ...rest] = linksOf(item, version, origin);

  return (
    <section aria-label="Links" className="mt-[18px]">
      {rest.length > 0 && <h3 className="mb-2 font-semibold">Links</h3>}
      <div className="grid gap-px overflow-hidden rounded-lg">
        <div className="flex">
          <LinkRow key={first.url} link={first} onCopy={copy} />
          <button
            aria-label="QR code"
            aria-pressed={showsCode}
            className="border-line bg-raise aria-pressed:text-amber grid w-12 shrink-0 place-items-center border-l hover:bg-[#30333a]"
            onClick={() => {
              setShowsCode(!showsCode);
            }}
            title="QR code"
            type="button"
          >
            <QrCode aria-hidden className="size-[18px]" />
          </button>
        </div>
        {rest.map((link) => (
          <LinkRow key={link.url} link={link} onCopy={copy} />
        ))}
      </div>
      {showsCode && (
        <div className="text-dim mt-3 flex items-center gap-4">
          <QrImage text={first.url} />
        </div>
      )}
    </section>
  );
};

export const FolderNote = ({
  version,
}: {
  readonly version: Version;
}): ReactNode =>
  version.folder && (
    <p className="text-dim text-note mt-3">
      Downloads from here as a .tar.zst archive. On a computer, carry get gives
      you the folder.
    </p>
  );

export const KeepSwitch = ({ item, version }: Chosen): ReactNode => {
  const { now, place, setKept } = useApp();
  const current = useAtomValue(now);
  const keep = useAtomSet(setKept);

  return (
    <button
      aria-checked={item.kept}
      className="group border-line flex w-full items-center justify-between gap-3 border-y py-3.5 text-left"
      onClick={() => {
        keep({ id: item.id, kept: !item.kept });
      }}
      role="switch"
      type="button"
    >
      <span className="grid">
        <span className="font-semibold">Keep</span>
        <small className="text-note text-dim">
          {keepNote(place, item, version, current)}
        </small>
      </span>
      <span
        aria-hidden
        className="group-aria-checked:bg-amber relative h-6 w-10 shrink-0 rounded-full bg-[#4a4e54] transition-colors duration-150 after:absolute after:top-[3px] after:left-[3px] after:size-[18px] after:rounded-full after:bg-white after:transition-transform after:duration-150 group-aria-checked:after:translate-x-4 motion-reduce:transition-none motion-reduce:after:transition-none"
      />
    </button>
  );
};

export const DeleteButton = ({ item, version }: Chosen): ReactNode => {
  const ask = useAtomSet(useApp().deleting);

  return (
    <button
      className="text-dim hover:bg-raise hover:text-ink mt-3 -ml-2 inline-flex h-9 items-center gap-2 rounded-lg px-2 font-medium max-[700px]:h-12 pointer-coarse:min-h-11"
      onClick={() => {
        ask({ item, version });
      }}
      type="button"
    >
      <Trash2 aria-hidden className="size-[18px]" />
      Delete
    </button>
  );
};

export const DeleteDialog = ({
  onDeleted,
}: {
  readonly onDeleted: (id: ItemId) => void;
}): ReactNode => {
  const app = useApp();
  const remove = useAtomSet(app.remove);
  const [target, ask] = useAtom(app.deleting);

  if (target === null) {
    return null;
  }

  const { item, version } = target;
  const several = item.versions.length > 1;

  const close = () => {
    ask(null);
  };

  return (
    <Modal
      className={dialogBox}
      label={`Delete ${nameOf(item, version)}`}
      onClose={close}
    >
      <h2 className="text-lg font-semibold wrap-anywhere">
        Delete {nameOf(item, version)}?
      </h2>
      <p className="text-dim mt-1">
        Its links stop working. This can’t be undone.
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button className={quiet} onClick={close} type="button">
          Cancel
        </button>
        {several && (
          <button
            className={quiet}
            onClick={() => {
              close();
              remove({ item, version: version.number });
            }}
            type="button"
          >
            Delete version {version.number}
          </button>
        )}
        <button
          className={`${primary} h-9 max-[700px]:h-12`}
          onClick={() => {
            close();
            remove({ item, version: null });
            onDeleted(item.id);
          }}
          type="button"
        >
          {several ? "Delete all versions" : "Delete"}
        </button>
      </div>
    </Modal>
  );
};
