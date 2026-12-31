import type { Alias, Item, ItemId, Sha256, UploadId } from "./domain.ts";

export const writeHeader = "x-carryall";

export const reservedAliases: ReadonlySet<string> = new Set([
  "api",
  "f",
  "i",
  "assets",
]);

export const hashPrefixLength = 16;

export const uploadContentPath = (id: UploadId, offset: number): string =>
  `/api/uploads/${id}/content?offset=${offset}`;

export const filePath = (sha256: Sha256, fileName: string): string =>
  `/f/${sha256.slice(0, hashPrefixLength)}/${encodeURIComponent(fileName)}`;

export const latestPath = (alias: Alias): string => `/${alias}/latest`;

export const itemPath = (id: ItemId): string => `/i/${id}`;

export const newestPath = ({ alias, id }: Pick<Item, "alias" | "id">): string =>
  alias === null ? `${itemPath(id)}/latest` : latestPath(alias);

export const thumbnailPath = (id: ItemId, version: number): string =>
  `/api/items/${id}/versions/${version}/thumbnail`;

export const pagePath = (id: ItemId, version: number, page: number): string =>
  `/api/items/${id}/versions/${version}/pages/${page}`;
