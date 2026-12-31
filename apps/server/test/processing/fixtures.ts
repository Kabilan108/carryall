import { Effect, FileSystem } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

interface Line {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly size?: number;
}

interface PdfOptions {
  readonly page?: string;
  readonly trailer?: string;
  readonly width?: number;
  readonly height?: number;
}

export const run = Effect.fnUntraced(function* run(
  tool: string,
  args: readonly string[]
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return yield* spawner.string(
    ChildProcess.make(tool, args, { stderr: "ignore" })
  );
});

export const dense = Array.from({ length: 60 }, (_, row) => ({
  size: 9,
  text: "the relay closed the connection after a long timeout ".repeat(2),
  x: 40,
  y: 750 - row * 12,
}));

const assemble = (
  pageNumbers: readonly number[],
  rest: readonly string[],
  trailer = ""
): Uint8Array => {
  const kids = pageNumbers.map((number) => `${number} 0 R`).join(" ");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pageNumbers.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...rest,
  ];

  let body = "%PDF-1.4\n";

  const entries = objects.map((object, index) => {
    const offset = `${body.length}`.padStart(10, "0");
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;

    return `${offset} 00000 n \n`;
  });

  return new TextEncoder().encode(
    `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries.join("")}trailer
<< /Size ${objects.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${body.length}\n%%EOF`
  );
};

export const pdf = (
  pages: readonly (readonly Line[])[],
  { height = 792, page = "", trailer = "", width = 612 }: PdfOptions = {}
): Uint8Array =>
  assemble(
    pages.map((_, index) => 4 + index * 2),
    pages.flatMap((lines, index) => {
      const content = lines
        .map(
          ({ size = 20, text, x, y }) =>
            `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`
        )
        .join("\n");

      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ${page}
          /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
    trailer
  );

const swollenContent = `789c${Bun.deflateSync(
  Array.from(
    { length: 1200 },
    (_, index) =>
      `BT /F1 0.01 Tf ${(index % 80) * 7} ${9 + Math.floor(index / 80) * 9} Td (${"&".repeat(40)}) Tj ET`
  ).join("\n")
).toHex()}`;

export const swellingPdf = assemble(
  Array.from({ length: 200 }, (_, index) => 5 + index),
  [
    `<< /Filter [/ASCIIHexDecode /FlateDecode] /Length ${swollenContent.length} >>
stream\n${swollenContent}\nendstream`,
    ...Array.from(
      { length: 200 },
      () => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]
        /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>`
    ),
  ]
);

export const lockedPdf = pdf([[{ text: "secret", x: 100, y: 400 }]], {
  trailer: `/ID [<00> <00>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4
    /O <${"11".repeat(32)}> /U <${"22".repeat(32)}> >>`,
});

export const screenshot = Effect.fnUntraced(function* screenshot(
  lines: readonly Line[],
  format: "jpeg" | "png" = "png"
) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFile(`${folder}/page.pdf`, pdf([lines]));

  yield* run("pdftoppm", [
    "-singlefile",
    "-r",
    "144",
    `-${format}`,
    `${folder}/page.pdf`,
    `${folder}/page`,
  ]);

  return yield* fs.readFile(
    `${folder}/page.${format === "png" ? "png" : "jpg"}`
  );
}, Effect.scoped);

const orientation = [
  0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00,
  0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00,
  0x00, 0x01, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
];

export const sidewaysPhoto = Effect.fnUntraced(function* sidewaysPhoto(
  lines: readonly Line[]
) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFile(`${folder}/a.jpg`, yield* screenshot(lines, "jpeg"));
  yield* run("vips", ["rot", `${folder}/a.jpg`, `${folder}/b.jpg`, "d270"]);
  const turned = yield* fs.readFile(`${folder}/b.jpg`);

  return new Uint8Array([
    ...turned.subarray(0, 2),
    ...orientation,
    ...turned.subarray(2),
  ]);
}, Effect.scoped);

export const made = Effect.fnUntraced(function* made(
  extension: string,
  tool: string,
  args: (file: string) => readonly string[]
) {
  const fs = yield* FileSystem.FileSystem;
  const file = `${yield* fs.makeTempDirectoryScoped()}/made.${extension}`;
  yield* run(tool, args(file));

  return yield* fs.readFile(file);
}, Effect.scoped);
