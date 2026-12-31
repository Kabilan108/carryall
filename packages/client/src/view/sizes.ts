const units = ["B", "KB", "MB", "GB", "TB"];

const rank = (bytes: number): number =>
  bytes < 1000
    ? 0
    : Math.min(units.length - 1, Math.floor(Math.log10(bytes / 0.9995) / 3));

const inUnit = (bytes: number, unit: number): string => {
  const amount = bytes / 1000 ** unit;

  return unit > 1 && amount < 100
    ? amount.toFixed(1).replace(/\.0$/u, "")
    : String(Math.round(amount));
};

export const sizeLabel = (bytes: number): string =>
  `${inUnit(bytes, rank(bytes))} ${units[rank(bytes)]}`;

export const sentLabel = (sent: number, size: number): string =>
  `${inUnit(sent, rank(size))} of ${sizeLabel(size)}`;

export const speedLabel = (bytesPerSecond: number): string =>
  `${sizeLabel(bytesPerSecond)}/s`;
