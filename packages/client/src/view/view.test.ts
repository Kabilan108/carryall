import {
  Alias,
  Box,
  Item,
  ItemId,
  Match,
  SearchHit,
  Sha256,
  Version,
} from "@carryall/contracts/domain";
import { DriveFull, Refused } from "@carryall/contracts/errors";
import { assert, describe, it } from "@effect/vitest";
import { DateTime } from "effect";

import { TransferFailed } from "../uploader.ts";
import { closeCrop, cropAround } from "./crop.ts";
import type { Place } from "./days.ts";
import { dayMillis, dayOf, shortDayName, timeAgo } from "./days.ts";
import { groupNote, keepNote, versionNote } from "./expiry.ts";
import { failureText } from "./failures.ts";
import {
  detailLabel,
  linksOf,
  nameOf,
  newestVersion,
  previewOf,
  shorten,
  thumbnailOf,
  typeOf,
  webAddress,
} from "./files.ts";
import type { Entry, Target } from "./listing.ts";
import {
  entryOf,
  groupByDay,
  isTarget,
  inView,
  machineTabs,
  noFilters,
  railDays,
  recentSince,
  sameName,
} from "./listing.ts";
import { findMatch, textAround } from "./passage.ts";
import { Pasted, readPasted } from "./pasted.ts";
import { edgeScroll } from "./rail.ts";
import {
  foundFiles,
  foundPlaces,
  markWords,
  openLabel,
  whereLabel,
} from "./search.ts";
import { hasSheet, sheetAround, sheetText } from "./sheets.ts";
import { sentLabel, sizeLabel } from "./sizes.ts";
import type { Sample } from "./transfers.ts";
import { addSample, transferLabels } from "./transfers.ts";

const london: Place = {
  locale: "en-GB",
  zone: DateTime.zoneMakeNamedUnsafe("Europe/London"),
};

const auckland: Place = {
  locale: "en-GB",
  zone: DateTime.zoneMakeNamedUnsafe("Pacific/Auckland"),
};

const at = (iso: string): number =>
  DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const now = at("2026-12-24T14:32:00Z");

const version = (
  number: number,
  daysAgo: number,
  fields: Partial<Version> = {}
): Version =>
  new Version({
    addedBy: "agent",
    createdAt: now - daysAgo * dayMillis - 240_000,
    expiresAt: now + (14 - daysAgo) * dayMillis,
    fileName: "koma-release.apk",
    folder: false,
    from: "sietch",
    mediaType: "application/octet-stream",
    number,
    pageCount: null,
    sha256: Sha256.make(String(number % 10).repeat(64)),
    size: 48_200_000,
    thumbnail: "none",
    ...fields,
  });

const item = (
  id: string,
  versions: Item["versions"],
  fields: Partial<Item> = {}
): Item =>
  new Item({
    alias: null,
    createdAt: now,
    id: ItemId.make(id),
    kept: false,
    kind: "file",
    name: versions[0].fileName,
    updatedAt: now,
    url: null,
    versions,
    ...fields,
  });

const linkTo = (url: string) =>
  webAddress(item("a", [version(1, 0)], { kind: "link", url }));

const pdfWith = (pageCount: number | null) => {
  const only = version(1, 0, {
    fileName: "lease.pdf",
    mediaType: "application/pdf",
    pageCount,
  });

  return [
    previewOf(item("a", [only]), only),
    detailLabel(item("a", [only]), only),
  ];
};

const shownArchive = (folder: boolean) => {
  const only = version(1, 0, { fileName: "photos.tar.zst", folder });

  return [nameOf(item("a", [only]), only), typeOf(item("a", [only]), only)];
};

const newest = (items: readonly Item[]) =>
  items.map((each) => entryOf(each, newestVersion(each)));

const ids = (entries: readonly Entry[]) =>
  entries.map((entry) => String(entry.item.id));

const matchOn = (page: number, source: Match["source"] = "pdf") =>
  new Match({
    after: " set to 30 s",
    before: "relay ",
    box: new Box({ height: 0.02, width: 0.1, x: 0.4, y: 0.5 }),
    hit: "timeout",
    page,
    source,
  });

const marked = (text: string, query: string) =>
  markWords(text, query)
    .map(({ hit, text: part }) => (hit ? `[${part}]` : part))
    .join("");

const every = (millis: number, bytes: number, count: number) => {
  let samples: readonly Sample[] = [];

  for (let index = 0; index < count; index += 1) {
    samples = addSample(samples, { at: index * millis, sent: index * bytes });
  }

  return samples;
};

const linkTexts = (versions: Item["versions"]) => {
  const named = item("0f3c9a71-aaaa", versions);

  return linksOf(named, newestVersion(named), "https://carryall.ts.net").map(
    ({ text, url }) => [text, url]
  );
};

const openLabelOf = (fields: Partial<Item>, fileName: string) => {
  const only = version(1, 0, { fileName });

  return openLabel(entryOf(item("a", [only], fields), only));
};

const showsSheet = (fileName: string, fields: Partial<Version> = {}) => {
  const only = version(1, 0, { fileName, ...fields });

  return hasSheet(item("a", [only]), only);
};

describe("days", () => {
  it("counts days in the given time zone", () => {
    const evening = at("2026-12-24T22:30:00Z");

    assert.strictEqual(dayOf(auckland, evening) - dayOf(london, evening), 1);
  });

  it.each([
    ["2026-12-24T14:31:30Z", "Just now"],
    ["2026-12-24T14:33:00Z", "Just now"],
    ["2026-12-24T14:28:00Z", "4 min ago"],
    ["2026-12-24T13:20:00Z", "1 h ago"],
    ["2026-12-23T09:00:00Z", "Yesterday"],
    ["2026-12-21T09:00:00Z", "3 days ago"],
    ["2026-11-09T09:00:00Z", "9 November"],
    ["2025-11-09T09:00:00Z", "9 November 2025"],
  ])("says when %s was", (when, expected) => {
    assert.strictEqual(timeAgo(london, at(when), now), expected);
  });

  it("names rail days", () => {
    const today = dayOf(london, now);

    assert.deepStrictEqual(
      [0, 1, 2, 45].map((age) => shortDayName(london, today - age, today)),
      ["Today", "Yesterday", "Tue 22", "9 Nov"]
    );
  });
});

describe("sizes", () => {
  it.each([
    [0, "0 B"],
    [999, "999 B"],
    [6000, "6 KB"],
    [820_000, "820 KB"],
    [18_000_000, "18 MB"],
    [48_200_000, "48.2 MB"],
    [412_000_000, "412 MB"],
    [3_400_000_000, "3.4 GB"],
    [999_999, "1 MB"],
    [999_960_000, "1 GB"],
  ])("writes %i bytes", (bytes, expected) => {
    assert.strictEqual(sizeLabel(bytes), expected);
  });

  it("keeps both numbers in the unit of the whole", () => {
    assert.strictEqual(sentLabel(700_000_000, 3_400_000_000), "0.7 of 3.4 GB");
  });
});

describe("files", () => {
  it("recognises types from the media type, then the name", () => {
    const types = [
      version(1, 0),
      version(1, 0, { fileName: "a.pdf", mediaType: "application/pdf" }),
      version(1, 0, { fileName: "notes.md" }),
      version(1, 0, { fileName: "bench.tar.zst" }),
      version(1, 0, { fileName: "mystery" }),
    ].map((each) => typeOf(item("a", [each]), each));

    assert.deepStrictEqual(types, [
      "android",
      "pdf",
      "text",
      "archive",
      "file",
    ]);
  });

  it("shows a folder without its archive ending, but not a real archive", () => {
    assert.deepStrictEqual(shownArchive(true), ["photos", "folder"]);
    assert.deepStrictEqual(shownArchive(false), ["photos.tar.zst", "archive"]);
  });

  it("only links to web addresses", () => {
    assert.strictEqual(linkTo("https://a.example/b"), "https://a.example/b");
    assert.isNull(linkTo("data:text/html,<b>"));
  });

  it("finds the newest version whatever the order", () => {
    const koma = item("koma", [version(6, 1), version(7, 0), version(5, 3)]);

    assert.strictEqual(newestVersion(koma).number, 7);
  });

  it("offers a fixed link and a moving one", () => {
    const koma = item("koma", [version(7, 0)], { alias: Alias.make("koma") });

    const links = linksOf(
      koma,
      newestVersion(koma),
      "https://carryall.example.ts.net"
    );

    assert.deepStrictEqual(links, [
      {
        label: "Always version 7",
        text: "carryall.example.ts.net/f/7777777777777777/koma-release.apk",
        url: "https://carryall.example.ts.net/f/7777777777777777/koma-release.apk",
      },
      {
        label: "Always the newest version",
        text: "carryall.example.ts.net/koma/latest",
        url: "https://carryall.example.ts.net/koma/latest",
      },
    ]);
  });

  it("offers the moving link without an alias once there are versions", () => {
    assert.strictEqual(linkTexts([version(1, 0)]).length, 1);
    assert.deepStrictEqual(linkTexts([version(2, 0), version(1, 1)])[1], [
      "carryall.ts.net/i/0f3c9a71-aaaa/latest",
      "https://carryall.ts.net/i/0f3c9a71-aaaa/latest",
    ]);
  });

  it("uses small images as their own thumbnail until one is ready", () => {
    const png = { fileName: "a.png", mediaType: "image/png" };

    const thumbnail = (fields: Partial<Version>) => {
      const only = version(1, 0, { ...png, ...fields });

      return thumbnailOf(item("a", [only]), only);
    };

    assert.strictEqual(
      thumbnail({ thumbnail: "ready" }),
      "/api/items/a/versions/1/thumbnail"
    );
    assert.strictEqual(
      thumbnail({ size: 9000, thumbnail: "pending" }),
      "/f/1111111111111111/a.png"
    );
    assert.isNull(thumbnail({ size: 90_000_000, thumbnail: "pending" }));
    assert.isNull(thumbnail({ mediaType: "image/svg+xml", size: 9000 }));
  });

  it("previews a PDF once its pages are counted", () => {
    assert.deepStrictEqual(pdfWith(null), ["none", "PDF"]);
    assert.deepStrictEqual(pdfWith(9), ["pages", "9 pages"]);
  });

  it("shortens long names in the middle", () => {
    assert.strictEqual(shorten("home-screen-dark.png", 16), "home-sc…dark.png");
  });
});

describe("expiry", () => {
  const koma = item("koma", [version(7, 0), version(6, 1)]);

  it("says when the chosen version goes", () => {
    assert.strictEqual(
      keepNote(london, koma, koma.versions[0], now),
      "Version 7 deletes on 7 January, in 14 days"
    );
    assert.strictEqual(versionNote(london, version(6, 1), now), "13 days left");
    assert.strictEqual(versionNote(london, version(1, 14), now), "Last day");
  });

  it("says kept files stay", () => {
    const kept = version(1, 40, { expiresAt: null });

    assert.strictEqual(
      keepNote(london, item("a", [kept], { kept: true }), kept, now),
      "Stays until you delete it"
    );
  });

  it("describes a day only when its files go together", () => {
    const old = item("old", [version(1, 9)]);

    const renewed = item("new", [
      version(1, 9, { expiresAt: now + dayMillis }),
    ]);

    assert.strictEqual(
      groupNote(london, [koma.versions[0]], now),
      "Deletes on 7 January"
    );
    assert.strictEqual(
      groupNote(london, old.versions, now),
      "Deletes in 5 days"
    );
    assert.strictEqual(
      groupNote(london, [...old.versions, ...renewed.versions], now),
      ""
    );
  });
});

describe("listing", () => {
  const koma = item("koma", [version(7, 0)]);

  const photo = item("photo", [
    version(1, 1, { addedBy: "you", from: "iPad" }),
  ]);

  const kept = item("kept", [version(1, 45, { expiresAt: null })], {
    kept: true,
  });

  const released = item("released", [version(1, 45, { expiresAt: now + 1 })]);
  const all = [koma, photo, kept, released];

  it("keeps old kept files out of Recent but never hides an expiring one", () => {
    assert.deepStrictEqual(
      ids(inView(newest(all), noFilters, recentSince(now))),
      ["koma", "photo", "released"]
    );
    assert.deepStrictEqual(
      ids(inView(newest(all), { ...noFilters, kept: true }, 0)),
      ["kept"]
    );
  });

  it("counts machines and hides empty ones", () => {
    assert.deepStrictEqual(
      machineTabs(newest([koma, photo]), null).map(({ count, label }) => [
        label,
        count,
      ]),
      [
        ["All", 2],
        ["iPad", 1],
        ["sietch", 1],
      ]
    );
  });

  it("keeps the chosen machine when it empties", () => {
    assert.deepStrictEqual(
      machineTabs(newest([koma]), "iPad").map(({ count, label }) => [
        label,
        count,
      ]),
      [
        ["All", 1],
        ["iPad", 0],
        ["sietch", 1],
      ]
    );
  });

  it("groups by day, newest first", () => {
    assert.deepStrictEqual(
      groupByDay(london, newest([photo, koma, kept]), now).map(
        ({ entries, name }) => [name, ids(entries)]
      ),
      [
        ["Today", ["koma"]],
        ["Yesterday", ["photo"]],
        ["9 November", ["kept"]],
      ]
    );
  });

  it("puts only days with files on the rail", () => {
    const days = railDays(
      london,
      groupByDay(london, newest([koma, photo, kept]), now),
      now
    );

    assert.deepStrictEqual(
      days.map(({ label, shortName }) => [shortName, label]),
      [
        ["Today", "Today, 1 file"],
        ["Yesterday", "Yesterday, 1 file"],
        ["9 Nov", "9 November, 1 file"],
      ]
    );
  });

  it("finds every file with the same name", () => {
    assert.deepStrictEqual(sameName([koma, kept], "koma-release.apk"), [
      koma,
      kept,
    ]);
    assert.deepStrictEqual(sameName(all, "other.apk"), []);
  });
});

describe("search", () => {
  const manual = item("manual", [
    version(1, 3, {
      fileName: "wiring-diagram.pdf",
      mediaType: "application/pdf",
      pageCount: 4,
    }),
  ]);

  const hits = [
    new SearchHit({
      itemId: manual.id,
      matches: [matchOn(1, "name"), matchOn(2), matchOn(4)],
      version: 1,
    }),
    new SearchHit({
      itemId: ItemId.make("deleted"),
      matches: [matchOn(1)],
      version: 1,
    }),
  ];

  it("prefers a match in the contents and drops deleted files", () => {
    const [first, ...rest] = foundFiles([manual], hits);

    assert.strictEqual(rest.length, 0);
    assert.strictEqual(first?.match && whereLabel(first.match), "Page 2");
  });

  it("steps through every place", () => {
    assert.deepStrictEqual(
      foundPlaces([manual], hits).map((found) => found.match?.page),
      [2, 4]
    );
  });

  it("marks the start of words, taking the query literally", () => {
    assert.strictEqual(
      marked("home-screen.png", "scr HOME"),
      "[home]-[scr]een.png"
    );
    assert.strictEqual(marked("a (b).txt", "(b"), "a ([b]).txt");
    assert.strictEqual(marked("a-b.txt", "a-b"), "[a]-[b].txt");
    assert.strictEqual(marked("untimed", "time"), "untimed");
    assert.strictEqual(marked("anything", " "), "anything");
  });

  it.each(
    "! \" # $ % & ' ( ) * + , - . / : ; < = > ? @ [ \\ ] ^ _ ` { | } ~".split(
      " "
    )
  )("accepts %s in a search", (sign) => {
    assert.strictEqual(marked("hello world", sign), "hello world");
    assert.strictEqual(
      marked("hello world", `hel${sign}wor`),
      "[hel]lo [wor]ld"
    );
  });

  it("keeps a place when other results arrive before it", () => {
    const other = item("other", [version(1, 0)]);
    const last: Target = { item: manual.id, place: 2, version: 1 };

    const later = foundPlaces(
      [other, manual],
      [
        new SearchHit({ itemId: other.id, matches: [matchOn(1)], version: 1 }),
        ...hits,
      ]
    );

    assert.strictEqual(later.findIndex(isTarget(last)), 2);
  });

  it("drops a hit whose version is gone", () => {
    const [hit] = hits;
    const newer = item("manual", [version(2, 0)]);

    assert.deepStrictEqual(foundFiles([newer], hit ? [hit] : []), []);
  });

  it("only offers to open what can be shown", () => {
    assert.strictEqual(
      openLabelOf({ kind: "link", url: "https://a.example" }, "a.example"),
      "Open page"
    );
    assert.strictEqual(openLabelOf({}, "backup.zip"), "Download");
    assert.strictEqual(openLabelOf({}, "notes.md"), "Open file");
  });

  it("centres the crop on the match and fills the frame", () => {
    const frame = { height: 158, width: 364 };

    const crop = cropAround(
      { height: 1684, width: 1190 },
      frame,
      {
        height: 0.02,
        width: 0.1,
        x: 0.4,
        y: 0.5,
      },
      closeCrop
    );

    assert.closeTo(crop.left + 0.45 * crop.width, frame.width / 2, 0.01);
    assert.closeTo(crop.top + 0.51 * crop.height, frame.height / 2, 0.01);
    assert.isAtLeast(crop.width, frame.width);
  });

  it("does not leave a gap when the match is in a corner", () => {
    const frame = { height: 158, width: 364 };
    const corner = { height: 0.02, width: 0.1, x: 0, y: 0 };

    const crop = cropAround(
      { height: 1684, width: 1190 },
      frame,
      corner,
      closeCrop
    );

    assert.strictEqual(crop.left, 0);
    assert.strictEqual(crop.top, 0);
  });
});

const textMatch = (before: string, hit: string, after: string) =>
  new Match({ after, before, box: null, hit, page: null, source: "text" });

const marksIn = (text: string, match: Match) => {
  const found = findMatch(text, match);

  return found && [found.start, text.slice(found.start, found.end)];
};

describe("passages", () => {
  it("finds the match whatever its spacing and accents", () => {
    assert.deepStrictEqual(
      marksIn(
        "timeout\nrelay (v2)\n\ttimeout  set to 30 s",
        textMatch("relay (v2) ", "timeout", " set to")
      ),
      [20, "timeout"]
    );
    assert.deepStrictEqual(
      marksIn(" the cafe\u0301s open", textMatch(" the ", "café", "s open")),
      [5, "cafe\u0301"]
    );
    assert.deepStrictEqual(
      marksIn("relayTimeout = 30", textMatch("relay", "Timeout", " = 30")),
      [5, "Timeout"]
    );
  });

  it("marks nothing rather than the wrong place", () => {
    assert.isNull(
      marksIn("pretimeout", textMatch("the relay ", "timeout", " is"))
    );
  });

  it("stays fast on long runs of spaces", () => {
    const text = `${" ".repeat(4_000_000)}x${" ".repeat(88)}timeout`;

    assert.deepStrictEqual(marksIn(text, textMatch(" ", "timeout", "")), [
      4_000_089,
      "timeout",
    ]);
  });

  it("shows the part of a long text around the match", () => {
    const text = `${"a ".repeat(500)}relay timeout ${"b ".repeat(500)}`;
    const match = textMatch("relay ", "timeout", " b");
    const { after, before, hit, partial } = textAround(text, match, 100);

    assert.strictEqual(before.length + hit.length + after.length, 100);
    assert.isTrue(before.endsWith("relay "));
    assert.strictEqual(hit, "timeout");
    assert.isTrue(partial);
    assert.deepStrictEqual(textAround("short", null, 100), {
      after: "short",
      before: "",
      hit: "",
      partial: false,
    });
  });
});

describe("sheets", () => {
  it("shows text and code, but not empty files or ones with a picture", () => {
    assert.deepStrictEqual(
      ["a.md", "a.txt", "a.log", "a.json", "a.ts"].map((name) =>
        showsSheet(name)
      ),
      [true, true, true, true, true]
    );
    assert.isFalse(showsSheet("a.apk"));
    assert.isFalse(showsSheet("a.md", { size: 0 }));
    assert.isFalse(showsSheet("a.md", { thumbnail: "ready" }));
  });

  it("removes terminal codes and keeps markup as it is", () => {
    const escape = String.fromCodePoint(27);
    const bell = String.fromCodePoint(7);

    assert.strictEqual(
      sheetText(
        `\n\n${escape}[1;32mok${escape}[0m [a]\r\n\t${escape}]8;;https://a.example${bell}<b>link</b>${escape}]8;;${bell}\uFFFD${escape}[3`
      ),
      "ok [a]\n\t<b>link</b>"
    );
    assert.isNull(sheetText("PK\0\0"));
    assert.isNull(sheetText(" \n\n"));
  });

  it("starts close enough to the match to show it", () => {
    const { before } = sheetAround(
      new Match({
        after: "",
        before: `${"word ".repeat(15)}the relay `,
        box: null,
        hit: "timeout",
        page: null,
        source: "text",
      })
    );

    assert.isAtMost(before.length, 37);
    assert.match(before, /^…word .*the relay $/u);
  });
});

describe("edgeScroll", () => {
  it("moves only near the ends, faster further out", () => {
    assert.strictEqual(edgeScroll(200, 400) + 0, 0);
    assert.strictEqual(edgeScroll(390, 400), 6);
    assert.strictEqual(edgeScroll(900, 400), 8);
    assert.strictEqual(edgeScroll(10, 400), -6);
    assert.strictEqual(edgeScroll(-50, 400), -8);
  });
});

describe("transfers", () => {
  it("measures speed and time left", () => {
    assert.deepStrictEqual(
      transferLabels(every(100, 20_000_000, 11), 1_000_000_000),
      {
        fraction: 0.2,
        left: "4 seconds left",
        sent: "0.2 of 1 GB",
        speed: "200 MB/s",
      }
    );
  });

  it("forgets old speed", () => {
    const [first] = every(1000, 10, 30);

    assert.strictEqual(first?.at, 24_000);
  });

  it("starts again when a retry goes back", () => {
    const samples = addSample(every(100, 10, 5), { at: 900, sent: 5 });

    assert.deepStrictEqual(samples, [{ at: 900, sent: 5 }]);
  });

  it("says it is checking once everything is sent", () => {
    assert.strictEqual(
      transferLabels(every(1000, 50, 3), 100).left,
      "Checking"
    );
  });
});

describe("readPasted", () => {
  it("tells links from text and names text by its first line", () => {
    assert.deepStrictEqual(
      readPasted(" https://a.example/b?c=1\n"),
      Pasted.Link({ url: "https://a.example/b?c=1" })
    );
    assert.deepStrictEqual(
      readPasted("../Fix: <b>three</b> things\nmore"),
      Pasted.Text({
        fileName: "Fix b three b things.txt",
        text: "../Fix: <b>three</b> things\nmore",
      })
    );
    assert.deepStrictEqual(
      readPasted("data:text/html,<b>"),
      Pasted.Text({
        fileName: "data text html b.txt",
        text: "data:text/html,<b>",
      })
    );
    assert.isNull(readPasted(" \n "));
  });
});

describe("failureText", () => {
  it("explains what stopped", () => {
    assert.strictEqual(
      failureText(new DriveFull({ freeBytes: 98_000_000_000 })),
      "The drive is almost full, so uploads are stopped. 98 GB is free"
    );
    assert.strictEqual(
      failureText(new Refused({ reason: "Only web links can be added" })),
      "Only web links can be added"
    );
    assert.strictEqual(
      failureText(new TransferFailed({ cause: "reset" })),
      "The connection dropped"
    );
  });
});
