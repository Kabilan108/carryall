import { useAtom } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { requireNativeModule } from "expo";

import { readOrder } from "./machine-order-list.ts";

interface NativeMachineOrder {
  readonly machineOrder: () => string | null;
  readonly setMachineOrder: (order: string) => void;
}

interface MachineOrder {
  readonly order: readonly string[];
  readonly setOrder: (order: readonly string[]) => void;
}

const native = requireNativeModule<NativeMachineOrder>("CarryallTheme");

const machineOrder = Atom.writable(
  () => readOrder(native.machineOrder()),
  (ctx, order: readonly string[]) => {
    native.setMachineOrder(JSON.stringify(order));
    ctx.setSelf(order);
  }
);

export const useMachineOrder = (): MachineOrder => {
  const [order, setOrder] = useAtom(machineOrder);

  return { order, setOrder };
};
