import { senderNames } from "@carryall/client/view/files";
import type { DeviceKind, Sender } from "@carryall/contracts/domain";
import { useAtom, useAtomValue } from "@effect/atom-react";
import type { LucideIcon } from "lucide-react";
import {
  Laptop,
  MonitorSmartphone,
  PcCase,
  Server,
  Smartphone,
  Tablet,
} from "lucide-react";
import type { ReactNode } from "react";

import { senderIcons } from "./controls.tsx";
import { useApp } from "./hooks.ts";

const deviceIcons: Readonly<Record<DeviceKind, LucideIcon>> = {
  desktop: PcCase,
  laptop: Laptop,
  phone: Smartphone,
  server: Server,
  tablet: Tablet,
};

const DeviceIcon = ({ name }: { readonly name: string }): ReactNode => {
  const kind = useAtomValue(useApp().deviceKinds)[name];
  const Icon = kind ? deviceIcons[kind] : MonitorSmartphone;

  return (
    <Icon aria-hidden className="size-[15px] shrink-0" strokeWidth={1.75} />
  );
};

export const DeviceName = ({ name }: { readonly name: string }): ReactNode => (
  <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 align-top">
    <DeviceIcon name={name} />
    <span className="truncate">{name}</span>
  </span>
);

const chip =
  "flex shrink-0 items-center gap-1.5 rounded-[7px] font-medium whitespace-nowrap text-dim hover:text-ink";

const barChip = `${chip} h-8 px-[9px] aria-pressed:bg-raise aria-pressed:text-ink pointer-coarse:h-11`;

const phoneChip = `${chip} h-11 bg-panel aria-pressed:bg-ink aria-pressed:text-page`;

export const MachineTabs = ({
  phone,
}: {
  readonly phone: boolean;
}): ReactNode => {
  const app = useApp();
  const { tabs } = useAtomValue(app.onScreen);
  const [filters, setFilters] = useAtom(app.filters);

  return tabs.map(({ count, from, label }) => (
    <button
      aria-pressed={filters.from === from}
      className={phone ? `${phoneChip} px-[13px]` : barChip}
      key={label}
      onClick={() => {
        setFilters({ ...filters, from });
      }}
      type="button"
    >
      {from !== null && <DeviceIcon name={from} />}
      {label} <span className="font-normal opacity-75">{count}</span>
    </button>
  ));
};

const senders: readonly Sender[] = ["you", "agent"];

export const SenderToggles = ({
  phone,
}: {
  readonly phone: boolean;
}): ReactNode => {
  const app = useApp();
  const [filters, setFilters] = useAtom(app.filters);

  return (
    <div
      aria-label="Added by"
      className="border-line flex shrink-0 gap-1 border-l pl-2"
      role="group"
    >
      {senders.map((sender) => {
        const Icon = senderIcons[sender];
        const pressed = filters.addedBy === sender;

        return (
          <button
            aria-label={`Added by ${senderNames[sender]}`}
            aria-pressed={pressed}
            className={phone ? `${phoneChip} w-11 justify-center` : barChip}
            key={sender}
            onClick={() => {
              setFilters({ ...filters, addedBy: pressed ? null : sender });
            }}
            title={`Added by ${senderNames[sender]}`}
            type="button"
          >
            <Icon
              aria-hidden
              className={`shrink-0 ${phone ? "size-5" : "size-[15px]"}`}
              strokeWidth={1.75}
            />
            {!phone && senderNames[sender]}
          </button>
        );
      })}
    </div>
  );
};
