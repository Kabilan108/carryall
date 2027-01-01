import { senderNames } from "@carryall/client/view/files";
import type { Segment } from "@carryall/client/view/search";
import type { Sender } from "@carryall/contracts/domain";
import type { LucideIcon } from "lucide-react";
import { Bot, Search, UserRound, X } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { useLayoutEffect, useRef } from "react";

export const primary =
  "flex items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-amber px-4 font-semibold text-on-amber hover:bg-amber-bright";

export const quiet =
  "inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3.5 font-medium text-ink inset-ring inset-ring-edge hover:bg-raise disabled:opacity-40 max-[700px]:h-12 pointer-coarse:min-h-11";

export const iconButton =
  "grid size-9 shrink-0 place-items-center rounded-lg text-dim hover:bg-raise hover:text-ink max-[700px]:size-12 pointer-coarse:min-h-11 pointer-coarse:min-w-11";

export const senderIcons: Readonly<Record<Sender, LucideIcon>> = {
  agent: Bot,
  you: UserRound,
};

export const SenderName = ({
  addedBy,
}: {
  readonly addedBy: Sender;
}): ReactNode => {
  const Icon = senderIcons[addedBy];

  return (
    <span className="inline-flex items-center gap-1.5 align-top">
      <Icon aria-hidden className="size-[15px] shrink-0" strokeWidth={1.75} />
      {senderNames[addedBy]}
    </span>
  );
};

export const Marked = ({
  segments,
}: {
  readonly segments: readonly Segment[];
}): ReactNode => (
  <span className="wrap-anywhere">
    {segments.map(({ hit, start, text }) =>
      hit ? (
        <mark
          className="bg-mark text-on-amber rounded-[3px] px-0.5 py-px"
          key={start}
        >
          {text}
        </mark>
      ) : (
        <span key={start}>{text}</span>
      )
    )}
  </span>
);

export const SearchField = ({
  className,
  onChange,
  onClear,
  onFocus,
  ref,
  value,
}: {
  readonly className: string;
  readonly onChange: (query: string) => void;
  readonly onClear: (() => void) | null;
  readonly onFocus?: () => void;
  readonly ref?: Ref<HTMLInputElement>;
  readonly value: string;
}): ReactNode => (
  <label
    className={`text-dim inset-ring-line focus-within:inset-ring-amber flex items-center gap-2.5 rounded-lg pr-1 pl-3 inset-ring focus-within:inset-ring-2 ${className}`}
  >
    <Search aria-hidden className="size-[18px] shrink-0" />
    <input
      aria-label="Search names and contents"
      autoComplete="off"
      className="text-ink placeholder:text-dim min-w-0 flex-1 bg-transparent outline-none max-[700px]:text-base"
      enterKeyHint="search"
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onFocus={onFocus}
      placeholder="Search names and contents"
      ref={ref}
      spellCheck={false}
      type="text"
      value={value}
    />
    {onClear && (
      <button
        aria-label="Clear search"
        className="text-dim hover:bg-raise hover:text-ink relative mr-1 grid size-8 shrink-0 place-items-center rounded-md after:absolute after:-inset-1.5"
        onClick={onClear}
        type="button"
      >
        <X aria-hidden className="size-[18px]" />
      </button>
    )}
  </label>
);

export const Modal = ({
  children,
  className,
  label,
  onClose,
}: {
  readonly children: ReactNode;
  readonly className: string;
  readonly label: string;
  readonly onClose: () => void;
}): ReactNode => {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();

    return () => {
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      aria-label={label}
      className={`text-ink outline-none ${className}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      ref={ref}
    >
      {children}
    </dialog>
  );
};

export const dialogBox =
  "m-auto w-[min(440px,calc(100vw-32px))] rounded-xl bg-panel p-5 inset-ring inset-ring-line";
