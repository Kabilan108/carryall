export interface Member {
  readonly name: string;
  readonly type: "file" | "folder" | "hardlink" | "symlink";
  readonly mode?: number;
  readonly contents?: string;
  readonly linkTo?: string;
}

const blockBytes = 512;

const typeFlags = { file: "0", folder: "5", hardlink: "1", symlink: "2" };

const octal = (value: number, length: number) =>
  `${value.toString(8).padStart(length - 1, "0")}\0`;

const memberBlocks = ({
  contents = "",
  linkTo = "",
  mode = 0o755,
  name,
  type,
}: Member): Buffer => {
  const body = Buffer.from(contents);
  const header = Buffer.alloc(blockBytes);
  header.write(name, 0, 100, "latin1");
  header.write(octal(mode, 8), 100);
  header.write(octal(0, 8), 108);
  header.write(octal(0, 8), 116);
  header.write(octal(body.length, 12), 124);
  header.write(octal(0, 12), 136);
  header.write(" ".repeat(8), 148);
  header.write(typeFlags[type], 156);
  header.write(linkTo, 157, 100);
  header.write("ustar\u000000", 257);
  let sum = 0;

  for (const byte of header) {
    sum += byte;
  }

  header.write(octal(sum, 7), 148);

  return Buffer.concat([
    header,
    body,
    Buffer.alloc((blockBytes - (body.length % blockBytes)) % blockBytes),
  ]);
};

export const packed = (members: readonly Member[]): Buffer =>
  Bun.zstdCompressSync(
    Buffer.concat([...members.map(memberBlocks), Buffer.alloc(blockBytes * 2)])
  );
