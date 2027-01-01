export type FileIcon =
  | "android"
  | "archive"
  | "audio"
  | "c"
  | "css"
  | "database"
  | "disk"
  | "file"
  | "go"
  | "html"
  | "image"
  | "javascript"
  | "json"
  | "markdown"
  | "model"
  | "pdf"
  | "python"
  | "rust"
  | "shell"
  | "table"
  | "text"
  | "typescript"
  | "video"
  | "yaml";

const byExtension: readonly (readonly [FileIcon, RegExp])[] = [
  ["android", /\.(?:apk|aab|apks)$/iu],
  ["archive", /\.(?:zip|tar|gz|tgz|zst|xz|bz2|7z|rar)$/iu],
  ["audio", /\.(?:mp3|m4a|wav|flac|ogg|opus|aac)$/iu],
  ["c", /\.(?:c|cc|cpp|h|hpp|ino)$/iu],
  ["css", /\.(?:css|scss|sass)$/iu],
  ["database", /\.(?:sql|db|sqlite|sqlite3)$/iu],
  ["disk", /\.(?:iso|img|dmg|qcow2)$/iu],
  ["go", /\.go$/iu],
  ["html", /\.html?$/iu],
  ["image", /\.(?:png|jpe?g|gif|webp|avif|bmp|heic|heif|svg|tiff?)$/iu],
  ["javascript", /\.(?:[cm]?js|jsx)$/iu],
  ["json", /\.jsonl?$/iu],
  ["markdown", /\.(?:md|markdown)$/iu],
  ["model", /\.(?:stl|3mf|obj|step|stp|glb|gltf|blend)$/iu],
  ["pdf", /\.pdf$/iu],
  ["python", /\.py$/iu],
  ["rust", /\.rs$/iu],
  ["shell", /\.(?:sh|bash|zsh|fish)$/iu],
  ["table", /\.(?:csv|tsv|xlsx?|ods)$/iu],
  ["text", /\.(?:txt|log|ini|conf|toml)$/iu],
  ["typescript", /\.(?:[cm]?ts|tsx)$/iu],
  ["video", /\.(?:mp4|mov|webm|mkv|m4v|avi)$/iu],
  ["yaml", /\.ya?ml$/iu],
];

export const fileIconOf = (name: string): FileIcon =>
  byExtension.find(([, pattern]) => pattern.test(name))?.[0] ?? "file";
