import type { Sender } from "@carryall/contracts/domain";
import { DateTime, Effect, FileSystem } from "effect";

import { made, pdf, run } from "../test/processing/fixtures.ts";

interface Link {
  readonly url: string;
}

interface Contents {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly folder?: boolean;
  readonly mediaType: string;
}

export interface Sample {
  readonly addedBy: Sender;
  readonly alias: string | null;
  readonly contents: Contents | Link;
  readonly daysAgo: number;
  readonly device: string;
  readonly kept: boolean;
}

interface Origin {
  readonly addedBy?: Sender;
  readonly alias?: string;
  readonly daysAgo: number;
  readonly device: string;
  readonly kept?: boolean;
}

const laptop = "laptop";

const desktop = "desktop";

const phone = "phone";

const tablet = "tablet";

export const sampleDevices = {
  [desktop]: "desktop",
  [laptop]: "laptop",
  [phone]: "phone",
  [tablet]: "tablet",
};

const sample = (
  contents: Contents | Link,
  { addedBy = "you", alias = "", daysAgo, device, kept = false }: Origin
): Sample => ({
  addedBy,
  alias: alias === "" ? null : alias,
  contents,
  daysAgo,
  device,
  kept,
});

const text = (
  fileName: string,
  lines: readonly string[],
  mediaType = "text/plain"
): Contents => ({
  bytes: new TextEncoder().encode(`${lines.join("\n")}\n`),
  fileName,
  mediaType,
});

const filler = (size: number, seed: number): Uint8Array => {
  const bytes = new Uint8Array(size);
  let state = seed;

  for (let index = 0; index < size; index += 1) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    bytes[index] = Math.floor(state / 65_536);
  }

  return bytes;
};

const binary = (fileName: string, size: number, seed: number): Contents => ({
  bytes: filler(size, seed),
  fileName,
  mediaType: "application/octet-stream",
});

const here = new URL(".", import.meta.url).pathname;

const photoPath = (name: string): string => `${here}photos/${name}.jpg`;

const photo = Effect.fnUntraced(function* photo(
  name: string,
  fileName: string
) {
  const fs = yield* FileSystem.FileSystem;

  return {
    bytes: yield* fs.readFile(photoPath(name)),
    fileName,
    mediaType: "image/jpeg",
  };
});

const heic = (name: string, fileName: string) =>
  made("heic", "vips", (file) => ["copy", photoPath(name), file]).pipe(
    Effect.map((bytes) => ({ bytes, fileName, mediaType: "image/heic" }))
  );

const drawing = Effect.fnUntraced(function* drawing(
  fileName: string,
  width: number,
  height: number,
  body: string
) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();

  yield* fs.writeFileString(
    `${folder}/a.svg`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="sans-serif">${body}</svg>`
  );

  yield* run("vips", ["copy", `${folder}/a.svg`, `${folder}/a.png`]);

  return {
    bytes: yield* fs.readFile(`${folder}/a.png`),
    fileName,
    mediaType: "image/png",
  };
}, Effect.scoped);

const errorScreen = drawing(
  "Screenshot_091204.png",
  1080,
  2340,
  `<rect width="1080" height="2340" fill="#14161a"/>${[
    "Gateway timeout",
    "The relay did not answer within 30 seconds.",
    "Check the connection and try again.",
  ]
    .map(
      (line, index) =>
        `<text x="60" y="${160 + index * 70}" font-size="40" fill="#d7dae0">${line}</text>`
    )
    .join("")}`
);

const chart = drawing(
  "loss-by-learning-rate.png",
  1400,
  800,
  `<rect width="1400" height="800" fill="#fff"/>
  <text x="80" y="60" font-size="32">Validation loss by learning rate</text>
  <path d="M80 100V720H1340" fill="none" stroke="#333" stroke-width="3"/>${[
    ["#2f6fdb", 180],
    ["#d9822b", 320],
    ["#3a9d5d", 620],
  ]
    .map(([color, rate]) => {
      const points = Array.from(
        { length: 64 },
        (_, step) =>
          `${80 + step * 20},${Math.round(680 - 540 * Math.exp((-step * 20) / Number(rate)))}`
      );

      return `<polyline points="${points.join(" ")}" fill="none" stroke="${color}" stroke-width="4"/>`;
    })
    .join("")}`
);

const document = (
  fileName: string,
  pages: readonly (readonly string[])[]
): Contents => ({
  bytes: pdf(
    pages.map((lines) =>
      lines.map((line, index) => ({
        size: index === 0 ? 24 : 14,
        text: line,
        x: 72,
        y: 700 - index * 28,
      }))
    )
  ),
  fileName,
  mediaType: "application/pdf",
});

const recording = made("m4a", "ffmpeg", (file) => [
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=180:duration=95",
  file,
]).pipe(
  Effect.map((bytes) => ({
    bytes,
    fileName: "Recording 14.m4a",
    mediaType: "audio/mp4",
  }))
);

const video = made("mp4", "ffmpeg", (file) => [
  "-loop",
  "1",
  "-i",
  photoPath("mountains"),
  "-t",
  "12",
  "-r",
  "10",
  "-vf",
  "scale=960:-2,format=yuv420p",
  file,
]).pipe(
  Effect.map((bytes) => ({
    bytes,
    fileName: "walkthrough.mp4",
    mediaType: "video/mp4",
  }))
);

const writeFiles = Effect.fnUntraced(function* writeFiles(
  name: string,
  files: readonly (readonly [path: string, contents: string])[]
) {
  const fs = yield* FileSystem.FileSystem;
  const base = yield* fs.makeTempDirectoryScoped();

  for (const [path, contents] of files) {
    const file = `${base}/${name}/${path}`;

    yield* fs.makeDirectory(file.slice(0, file.lastIndexOf("/")), {
      recursive: true,
    });

    yield* fs.writeFileString(file, `${contents}\n`);
  }

  return base;
});

const folder = Effect.fnUntraced(function* folder(
  name: string,
  files: Readonly<Record<string, string>>
) {
  const fs = yield* FileSystem.FileSystem;
  const base = yield* writeFiles(name, Object.entries(files));
  const archive = `${base}/folder.tar.zst`;
  yield* run("tar", ["--zstd", "-cf", archive, "-C", base, name]);

  return {
    bytes: yield* fs.readFile(archive),
    fileName: `${name}.tar.zst`,
    folder: true,
    mediaType: "application/zstd",
  };
}, Effect.scoped);

const archive = Effect.fnUntraced(function* archive() {
  const fs = yield* FileSystem.FileSystem;
  const base = yield* fs.makeTempDirectoryScoped();
  const names = ["dog", "door", "forest"].map((name) => `photos/${name}.jpg`);

  yield* run("bsdtar", ["-acf", `${base}/photos.zip`, "-C", here, ...names]);

  return {
    bytes: yield* fs.readFile(`${base}/photos.zip`),
    fileName: "photos-2025.zip",
    mediaType: "application/zip",
  };
}, Effect.scoped);

const siteBuild = Effect.fnUntraced(function* siteBuild() {
  const fs = yield* FileSystem.FileSystem;

  const pages = Array.from({ length: 14 }, (_, page) => [
    [`page-${page + 1}/index.html`, `<h1>Page ${page + 1}</h1>`] as const,
    [`page-${page + 1}/assets/style.css`, "body { margin: 0; }"] as const,
    [`page-${page + 1}/assets/main.js`, "export {};"] as const,
  ]);

  const base = yield* writeFiles("site", [
    ["README.md", "# Site"],
    ["sitemap.json", "[]"],
    ...pages.flat(),
  ]);

  yield* run("bsdtar", ["-acf", `${base}/a.zip`, "-C", base, "site"]);

  return {
    bytes: yield* fs.readFile(`${base}/a.zip`),
    fileName: "site-build.zip",
    mediaType: "application/zip",
  };
}, Effect.scoped);

const relayNotes = text("relay-box.md", [
  "# Relay box",
  "",
  "Notes for the **relay** box. See [the docs](https://docs.platformio.org).",
  "",
  "1. Flash the board",
  "2. Wire the relay",
  "   - red to 5 V",
  "   - black to ground",
  "",
  "> Check the fuse first.",
  "",
  "```cpp",
  "void setup() { relay::begin(); }",
  "```",
  "",
  "| Part | Count |",
  "| --- | ---: |",
  "| Relay | 2 |",
  "| Fuse | 1 |",
]);

const partsList = text(
  "parts-list.csv",
  [
    "part,supplier,note,count,price",
    '"Screws, M4",Corner shop,"says ""stainless"" on the box",16,0.12',
    "Relay module,,two channels,2,4.20",
    'Terminal block,Corner shop,"line one\nline two",4,0.85',
  ],
  "text/csv"
);

const buildLog = (fileName: string, count: number): readonly string[] =>
  Array.from({ length: count }, (_, line) => {
    const clock = DateTime.formatIso(DateTime.makeUnsafe(line * 1000)).slice(
      11,
      19
    );

    const step = ["resolve", "compile", "link", "test", "package"][line % 5];

    return `${clock}  ${fileName}  ${step}  ok in ${(line * 37) % 900} ms`;
  });

const shelf = (done: string): Contents =>
  text("kitchen-shelf.md", [
    "# Kitchen shelf",
    "",
    "- [x] Measure the alcove",
    "- [x] Order brackets",
    `- [${done}] Cut the boards`,
    "",
    "The left wall is 4 mm out of square, so cut the top board last.",
  ]);

const release = (build: number): Contents => ({
  ...binary("garden-release.apk", 2_000_000 + build * 40_000, build),
  mediaType: "application/vnd.android.package-archive",
});

const gear = (teeth: number): Contents =>
  text(
    `gear-${teeth}t.stl`,
    [
      "solid gear",
      ...Array.from({ length: teeth }, (_, tooth) => {
        const angle = (2 * Math.PI * tooth) / teeth;
        const next = (2 * Math.PI * (tooth + 1)) / teeth;

        return `facet normal 0 0 1
 outer loop
  vertex 0 0 0
  vertex ${Math.cos(angle) * 20} ${Math.sin(angle) * 20} 0
  vertex ${Math.cos(next) * 20} ${Math.sin(next) * 20} 0
 endloop
endfacet`;
      }),
      "endsolid gear",
    ],
    "model/stl"
  );

export const samples = Effect.gen(function* makeSamples() {
  const agent = "agent" as const;

  const builds = [41, 42, 43, 44, 45, 46, 47].map((build, index) =>
    sample(release(build), {
      addedBy: agent,
      alias: "garden",
      daysAgo: 6.2 - index,
      device: laptop,
    })
  );

  const walk = yield* Effect.forEach(
    ["forest", "waterfall", "path", "desk", "flower", "cow"],
    (name, index) =>
      photo(name, `PXL_10${index}231.jpg`).pipe(
        Effect.map((contents) =>
          sample(contents, { daysAgo: 4 + index * 0.01, device: phone })
        )
      )
  );

  const all = [
    ...builds,
    ...walk,
    sample(yield* photo("dog", "PXL_142210.jpg"), {
      daysAgo: 0.02,
      device: phone,
    }),
    sample(yield* errorScreen, { daysAgo: 0.05, device: phone }),
    sample(
      text("build-failed.log", [
        ...buildLog("app", 400),
        "error: relay timeout after 30000 ms",
        "  at Relay.connect (relay.ts:118)",
        "exit code 1",
      ]),
      { addedBy: agent, daysAgo: 0.07, device: desktop }
    ),
    sample(
      { url: "https://effect.website/docs/" },
      { daysAgo: 0.09, device: laptop }
    ),
    sample(yield* heic("village", "IMG_2231.heic"), {
      daysAgo: 1,
      device: tablet,
    }),
    sample(yield* heic("street", "IMG_2232.heic"), {
      daysAgo: 1.01,
      device: tablet,
    }),
    sample(
      document("wiring-diagram.pdf", [
        ["Gateway board wiring", "The 12 V feed enters at J1."],
        ["Relay", "Relay timeout is set by R14.", "Use 47k for 30 seconds."],
        ["Debug header", "Ground, 3.3 V, TX and RX from the board edge."],
      ]),
      { addedBy: agent, daysAgo: 1.1, device: desktop, kept: true }
    ),
    sample(yield* chart, { addedBy: agent, daysAgo: 1.15, device: desktop }),
    sample(
      text(
        "results.csv",
        [
          "run,rate,steps,loss",
          ...Array.from(
            { length: 120 },
            (_, row) =>
              `${row},${["3e-4", "1e-4", "3e-5"][row % 3]},4000,${(0.4 + ((row * 7) % 50) / 100).toFixed(4)}`
          ),
        ],
        "text/csv"
      ),
      { addedBy: agent, daysAgo: 1.16, device: desktop }
    ),
    sample(yield* siteBuild(), {
      addedBy: agent,
      daysAgo: 0.11,
      device: desktop,
    }),
    sample(relayNotes, { addedBy: agent, daysAgo: 1.17, device: laptop }),
    sample(partsList, { daysAgo: 1.18, device: laptop }),
    sample(shelf(" "), { alias: "shelf", daysAgo: 2.3, device: laptop }),
    sample(shelf("x"), { alias: "shelf", daysAgo: 1.2, device: laptop }),
    sample(
      yield* folder("bracket-drawings", {
        "README.md": "Print at 0.2 mm with four walls.",
        "parts/arm.txt": "Arm, 2 off",
        "parts/spares/bolt.txt": "M4 bolt, 8 off",
        "sizes.csv": "part,width,height\narm,20,140",
      }),
      { daysAgo: 1.9, device: laptop }
    ),
    sample(gear(12), { daysAgo: 1.95, device: laptop }),
    sample(
      text("note.txt", ["Workshop opens at nine.", "Parking is at the back."]),
      { daysAgo: 2.1, device: phone }
    ),
    sample(yield* video, { daysAgo: 3, device: phone }),
    sample(yield* recording, { daysAgo: 4.3, device: phone }),
    sample(binary("nixos-minimal.iso", 8_000_000, 5), {
      addedBy: agent,
      daysAgo: 5.4,
      device: desktop,
    }),
    sample(
      text(
        "a-very-long-file-name-that-a-tool-exported-with-no-sense-of-restraint-final-v2.json",
        [JSON.stringify({ jobs: 14, state: "done" }, null, 2)],
        "application/json"
      ),
      { addedBy: agent, daysAgo: 7.2, device: desktop }
    ),
    sample(text("nightly.log", buildLog("nightly", 2500)), {
      addedBy: agent,
      daysAgo: 10.3,
      device: desktop,
    }),
    sample(
      text("relay.ts", [
        "export const relayTimeout = 30_000;",
        "",
        "export const connect = (url: string) => new WebSocket(url);",
      ]),
      { addedBy: agent, daysAgo: 13.2, device: laptop }
    ),
    sample(yield* photo("door", "workshop-door.jpg"), {
      daysAgo: 24,
      device: phone,
      kept: true,
    }),
    sample(
      document(
        "dishwasher-manual.pdf",
        Array.from({ length: 12 }, (_, page) => [
          `Dishwasher manual, page ${page + 1}`,
          "Rinse the filter every month.",
          "Error E24 means the drain is blocked.",
        ])
      ),
      { daysAgo: 41, device: tablet, kept: true }
    ),
    sample(
      yield* folder("old-laptop-config", {
        "config.fish": "set fish_greeting",
        "init.lua": "vim.o.number = true",
      }),
      { daysAgo: 58, device: laptop, kept: true }
    ),
    sample(
      { url: "https://sqlite.org/fts5.html" },
      {
        daysAgo: 77,
        device: laptop,
        kept: true,
      }
    ),
    sample(yield* archive(), { daysAgo: 96, device: desktop, kept: true }),
    sample(yield* photo("camera", "camera.jpg"), {
      daysAgo: 260,
      device: phone,
      kept: true,
    }),
  ];

  return all.toSorted((left, right) => right.daysAgo - left.daysAgo);
});
