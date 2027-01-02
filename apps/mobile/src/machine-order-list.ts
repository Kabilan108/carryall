import { Array, Option, Order, Schema } from "effect";

const SavedOrder = Schema.fromJsonString(Schema.Array(Schema.String));

export const readOrder = (saved: string | null): readonly string[] =>
  Option.getOrElse(Schema.decodeUnknownOption(SavedOrder)(saved), () => []);

export const inOrder = <Tab extends { readonly from: string | null }>(
  tabs: readonly Tab[],
  order: readonly string[]
): readonly Tab[] =>
  Array.sortWith(
    tabs,
    ({ from }) => {
      if (from === null) {
        return -1;
      }

      const place = order.indexOf(from);

      return place === -1 ? order.length : place;
    },
    Order.Number
  );

export const swapMachines = (
  order: readonly string[],
  shown: readonly string[],
  one: string,
  other: string
): readonly string[] =>
  [...new Set([...order, ...shown])].map((name) => {
    if (name === one) {
      return other;
    }

    return name === other ? one : name;
  });
