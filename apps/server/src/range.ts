export type Range =
  | "whole"
  | "unsatisfiable"
  | { readonly start: number; readonly end: number };

const singleRange = /^bytes=(?<first>\d*)-(?<last>\d*)$/u;

export const parseRange = (header: string, size: number): Range => {
  const { first = "", last = "" } = singleRange.exec(header)?.groups ?? {};

  if (first === "" && last === "") {
    return "whole";
  }

  const start = first === "" ? Math.max(0, size - Number(last)) : Number(first);

  const end =
    first === "" || last === "" ? size : Math.min(size, Number(last) + 1);

  if (first !== "" && last !== "" && Number(last) < start) {
    return "whole";
  }

  return start >= size ? "unsatisfiable" : { end, start };
};
