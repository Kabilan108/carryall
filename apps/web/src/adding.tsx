import type { NameClash, Transfer } from "@carryall/client/state/transfers";
import { atOnce } from "@carryall/client/state/transfers";
import { newestVersion } from "@carryall/client/view/files";
import { transferLabels } from "@carryall/client/view/transfers";
import type { ItemId } from "@carryall/contracts/domain";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { ArrowUp, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { dialogBox, Modal, primary, quiet } from "./controls.tsx";
import { useTimeAgo } from "./details.tsx";
import { useApp } from "./hooks.ts";
import { localFile } from "./platform.ts";

export const useAddFiles = (): ((files: Iterable<File>) => void) => {
  const add = useAtomSet(useApp().addFiles);

  return (files) => {
    add(Array.from(files, localFile));
  };
};

export const useFilePicker = (): readonly [ReactNode, () => void] => {
  const add = useAddFiles();
  const input = useRef<HTMLInputElement>(null);

  return [
    <input
      aria-label="Choose files"
      className="hidden"
      key="picker"
      multiple
      onChange={({ target }) => {
        add(target.files ?? []);
        target.value = "";
      }}
      ref={input}
      type="file"
    />,
    () => {
      input.current?.click();
    },
  ];
};

const Strip = ({
  device,
  phone,
  transfer,
}: {
  readonly device: string | null;
  readonly phone: boolean;
  readonly transfer: Transfer;
}): ReactNode => {
  const app = useApp();
  const cancel = useAtomSet(app.cancelTransfer);
  const retry = useAtomSet(app.retryTransfer);
  const { file, problem, samples } = transfer;
  const labels = transferLabels(samples, file.size);

  return (
    <section
      aria-label={`Uploading ${file.fileName}`}
      className={`bg-panel inset-ring-line mt-4 flex items-center gap-x-4 gap-y-2 rounded-lg px-3 py-2.5 inset-ring ${phone ? "flex-wrap" : ""}`}
    >
      <span className="bg-well text-dim grid h-11 w-15 shrink-0 place-items-center rounded-md">
        <ArrowUp aria-hidden className="size-5" />
      </span>
      <span className={`grid min-w-0 ${phone ? "flex-1" : "max-w-[40%]"}`}>
        <span className="truncate font-semibold">{file.fileName}</span>
        <small
          className={`text-note ${problem === null ? "text-dim" : "text-problem"}`}
          role={problem === null ? undefined : "alert"}
        >
          {problem ??
            (device === null ? "Uploading" : `Uploading from ${device}`)}
        </small>
      </span>
      {problem === null && (
        <>
          <span
            aria-label={`${file.fileName} upload`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(labels.fraction * 100)}
            className={`h-1 min-w-16 overflow-hidden rounded-full bg-[#3b3f44] ${phone ? "order-last basis-full" : "flex-1"}`}
            role="progressbar"
          >
            <span
              className="bg-amber block h-full"
              style={{ width: `${labels.fraction * 100}%` }}
            />
          </span>
          <span
            className={`text-dim flex gap-4 whitespace-nowrap ${phone ? "order-last w-full" : ""}`}
          >
            <span>{labels.sent}</span>
            {labels.speed !== "" && <span>{labels.speed}</span>}
            {labels.left !== "" && <span>{labels.left}</span>}
          </span>
        </>
      )}
      <span className={`flex gap-2 ${problem === null ? "" : "ml-auto"}`}>
        {problem !== null && (
          <button
            className={quiet}
            onClick={() => {
              retry(transfer.key);
            }}
            type="button"
          >
            Try again
          </button>
        )}
        <button
          className={quiet}
          onClick={() => {
            cancel(transfer.key);
          }}
          type="button"
        >
          {problem === null ? "Cancel" : "Remove"}
        </button>
      </span>
    </section>
  );
};

export const Uploads = ({ phone }: { readonly phone: boolean }): ReactNode => {
  const app = useApp();
  const transfers = useAtomValue(app.transfers);
  const name = AsyncResult.getOrElse(useAtomValue(app.device), () => null);

  const waiting = transfers
    .filter(({ problem }) => problem === null)
    .slice(atOnce);

  return (
    <>
      {transfers
        .filter((transfer) => !waiting.includes(transfer))
        .map((transfer) => (
          <Strip
            device={name}
            key={transfer.key}
            phone={phone}
            transfer={transfer}
          />
        ))}
      {waiting.length > 0 && (
        <p className="text-dim mt-3" role="status">
          {waiting.length} more waiting to upload
        </p>
      )}
    </>
  );
};

const ClashChoice = ({
  clash: { file, items, versionOf },
  index,
  onChange,
}: {
  readonly clash: NameClash;
  readonly index: number;
  readonly onChange: (versionOf: ItemId | null) => void;
}): ReactNode => {
  const ago = useTimeAgo();

  const choice = (id: ItemId | null, label: string, note: string) => (
    <label
      className="clear-both flex min-h-8 items-center gap-2.5 pointer-coarse:min-h-11"
      key={id}
    >
      <input
        checked={versionOf === id}
        className="accent-amber size-[18px]"
        name={`clash-${index}`}
        onChange={() => {
          onChange(id);
        }}
        type="radio"
      />
      <span>
        {label} <span className="text-dim">{note}</span>
      </span>
    </label>
  );

  return (
    <fieldset className="border-line border-t py-3">
      <legend className="float-left mb-1 w-full font-semibold wrap-anywhere">
        {file.fileName}
      </legend>
      {choice(null, "Add separately", "")}
      {items.map((item) => {
        const { createdAt, from } = newestVersion(item);

        return choice(
          item.id,
          "Add as new version",
          `of the one from ${from}, ${ago(createdAt)}`
        );
      })}
    </fieldset>
  );
};

export const ClashDialog = (): ReactNode => {
  const app = useApp();
  const [clashes, setClashes] = useAtom(app.clashes);
  const settle = useAtomSet(app.settleClashes);

  if (clashes.length === 0) {
    return null;
  }

  const cancel = () => {
    setClashes([]);
  };

  return (
    <Modal className={dialogBox} label="Already in Carryall" onClose={cancel}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          settle(clashes);
        }}
      >
        <h2 className="mb-3 text-lg font-semibold">
          {clashes.length === 1
            ? "A file with this name is already here"
            : "Files with these names are already here"}
        </h2>
        <div className="scroll-thin -mx-1 max-h-[50dvh] overflow-y-auto px-1">
          {clashes.map((clash, index) => (
            <ClashChoice
              clash={clash}
              index={index}
              key={`${index} ${clash.file.fileName}`}
              onChange={(versionOf) => {
                setClashes(clashes.with(index, { ...clash, versionOf }));
              }}
            />
          ))}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button className={quiet} onClick={cancel} type="button">
            Cancel
          </button>
          <button className={`${primary} h-9 max-[700px]:h-12`} type="submit">
            Add
          </button>
        </div>
      </form>
    </Modal>
  );
};

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.closest("input, textarea") !== null;

export const DropAndPaste = (): ReactNode => {
  const app = useApp();
  const addFiles = useAddFiles();
  const addPasted = useAtomSet(app.addPasted);
  const setNotice = useAtomSet(app.notice);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const listening = new AbortController();
    const { signal } = listening;

    const over = (event: DragEvent) => {
      if (event.dataTransfer && event.dataTransfer.types.length > 0) {
        event.preventDefault();
        setDragging(true);
      }
    };

    const leave = ({ relatedTarget }: DragEvent) => {
      if (relatedTarget === null) {
        setDragging(false);
      }
    };

    const drop = (event: DragEvent) => {
      const { dataTransfer } = event;
      event.preventDefault();
      setDragging(false);

      if (!dataTransfer) {
        return;
      }

      if (!dataTransfer.types.includes("Files")) {
        addPasted(
          dataTransfer.getData("text/uri-list") ||
            dataTransfer.getData("text/plain")
        );

        return;
      }

      const files: File[] = [];
      let folders = 0;

      for (const item of dataTransfer.items) {
        const file = item.getAsFile();

        if (item.webkitGetAsEntry()?.isDirectory === true) {
          folders += 1;
        } else if (file) {
          files.push(file);
        }
      }

      addFiles(files);

      if (folders > 0) {
        setNotice({
          text: "Folders can only be added with the carry command",
          tone: "problem",
        });
      }
    };

    const paste = (event: ClipboardEvent) => {
      const { clipboardData } = event;

      if (isTyping(event.target) || !clipboardData) {
        return;
      }

      event.preventDefault();

      if (clipboardData.files.length > 0) {
        addFiles(clipboardData.files);
      } else {
        addPasted(clipboardData.getData("text/plain"));
      }
    };

    window.addEventListener("dragover", over, { signal });
    window.addEventListener("dragleave", leave, { signal });
    window.addEventListener("drop", drop, { signal });
    window.addEventListener("paste", paste, { signal });

    return () => {
      listening.abort();
    };
  });

  return (
    dragging && (
      <div className="bg-page/80 pointer-events-none fixed inset-0 z-20 grid place-items-center p-4">
        <div className="border-amber grid size-full place-items-center rounded-xl border-2 border-dashed">
          <p className="flex items-center gap-3 text-lg font-semibold">
            <Upload aria-hidden className="text-amber size-6" />
            Drop to add
          </p>
        </div>
      </div>
    )
  );
};

export const LeaveWarning = (): ReactNode => {
  const unfinished = useAtomValue(useApp().unfinished);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };

    if (unfinished) {
      window.addEventListener("beforeunload", warn);
    }

    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [unfinished]);

  return null;
};
