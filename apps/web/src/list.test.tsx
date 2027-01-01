import { Carryall } from "@carryall/client/api";
import { createApp } from "@carryall/client/state/app";
import type { Transfer } from "@carryall/client/state/transfers";
import { closeCrop } from "@carryall/client/view/crop";
import { foundFiles } from "@carryall/client/view/search";
import {
  Box,
  Item,
  ItemId,
  Match,
  SearchHit,
  Sha256,
  UploadTarget,
  Version,
} from "@carryall/contracts/domain";
import { RegistryContext, RegistryProvider } from "@effect/atom-react";
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { AtomRegistry } from "effect/reactivity";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Uploads } from "./adding.tsx";
import { PageBoundary } from "./boundary.tsx";
import { Desktop } from "./desktop.tsx";
import { DeleteDialog, QrImage } from "./details.tsx";
import { AppContext } from "./hooks.ts";
import { Days, Waiting } from "./list.tsx";
import { Phone, SearchScreen } from "./phone.tsx";
import { Cropped } from "./picture.tsx";
import { home } from "./route.ts";
import { Sheet } from "./sheet.tsx";
import { Viewer } from "./viewer.tsx";

const manual = new Item({
  alias: null,
  createdAt: 0,
  id: ItemId.make("manual"),
  kept: false,
  kind: "file",
  name: "<img src=x>.pdf",
  updatedAt: 0,
  url: null,
  versions: [
    new Version({
      addedBy: "you",
      createdAt: 0,
      expiresAt: null,
      fileName: "<img src=x>.pdf",
      folder: false,
      from: "jacurutu",
      mediaType: "application/pdf",
      number: 2,
      pageCount: 4,
      seconds: null,
      sha256: Sha256.make("a".repeat(64)),
      size: 6_800_000,
      thumbnail: "ready",
    }),
  ],
});

const box = new Box({ height: 0.02, width: 0.1, x: 0.4, y: 0.5 });

const hit = new SearchHit({
  itemId: manual.id,
  matches: [
    new Match({
      after: " set to 30 s",
      before: "relay ",
      box,
      hit: "timeout",
      page: 4,
      source: "pdf",
    }),
  ],
  version: 2,
});

const page = new Item({
  alias: null,
  createdAt: 0,
  id: ItemId.make("page"),
  kept: false,
  kind: "link",
  name: "ratstack.sh/systems",
  updatedAt: 0,
  url: "https://ratstack.sh/systems",
  versions: [
    new Version({
      addedBy: "you",
      createdAt: 0,
      expiresAt: null,
      fileName: "ratstack.sh.txt",
      folder: false,
      from: "Pixel 9",
      mediaType: "text/uri-list",
      number: 1,
      pageCount: null,
      seconds: null,
      sha256: Sha256.make("b".repeat(64)),
      size: 27,
      thumbnail: "none",
    }),
  ],
});

const pageHit = new SearchHit({
  itemId: page.id,
  matches: [
    new Match({
      after: ".sh/systems",
      before: "",
      box: null,
      hit: "ratstack",
      page: null,
      source: "name",
    }),
  ],
  version: 1,
});

const ignore = () => {
  assert.isTrue(true);
};

const app = createApp({
  active: false,
  copy: () => Effect.void,
  layer: Carryall.layer("http://carryall").pipe(
    Layer.provideMerge(FetchHttpClient.layer)
  ),
  origin: "http://carryall",
  place: { locale: "en-GB", zone: DateTime.zoneMakeNamedUnsafe("UTC") },
  textFile: (fileName) => ({
    fileName,
    mediaType: "text/plain",
    send: () => Effect.void,
    size: 0,
  }),
});

describe("search results", () => {
  const markup = renderToStaticMarkup(
    <RegistryProvider>
      <AppContext value={app}>
        <Days
          gallery
          groups={[
            {
              day: 0,
              entries: foundFiles([manual, page], [hit, pageHit]),
              name: "Today",
              note: "",
            },
          ]}
          kept={false}
          onOpen={ignore}
          onSelect={ignore}
          selected={null}
          words="timeout"
        />
      </AppContext>
    </RegistryProvider>
  );

  it("shows the matching page with the box over it", () => {
    assert.include(markup, 'src="/api/items/manual/versions/2/pages/4"');
    assert.match(
      markup,
      /data-highlight="true" style="height:2%;left:40%;top:50%;width:10%"/u
    );
    assert.include(markup, "Open page 4");
    assert.match(markup, /relay <mark[^>]*>timeout<\/mark> set to 30 s/u);
  });

  it("opens a link result at its address", () => {
    assert.match(
      markup,
      /<a [^>]*href="https:\/\/ratstack\.sh\/systems"[^>]*>Open page<\/a>/u
    );
  });

  it("writes file names as text", () => {
    assert.include(markup, "&lt;img src=x&gt;.pdf");
    assert.notInclude(markup, "<img src=x>");
  });

  it("moves the picture so the box sits in the middle of the frame", () => {
    const cropped = renderToStaticMarkup(
      <Cropped
        box={box}
        frame={{ height: 158, width: 364 }}
        hitHeight={closeCrop}
        onLoad={ignore}
        picture={{ height: 1000, width: 1000 }}
        src="/page"
      />
    );

    assert.include(
      cropped,
      "height:1422px;left:-457.9px;top:-646.22px;width:1422px"
    );
  });
});

const [NewItem] = UploadTarget.members;

const failedUpload: Transfer = {
  file: {
    fileName: "nixos-sietch.iso",
    mediaType: "application/octet-stream",
    send: () => Effect.void,
    size: 10,
  },
  key: 1,
  kind: "file",
  problem: "The connection dropped",
  samples: [],
  sending: false,
  target: NewItem.make({}),
  uploadId: null,
};

const render = (
  children: ReactNode,
  prepare: (registry: AtomRegistry.AtomRegistry) => void
) => {
  const registry = AtomRegistry.make();
  prepare(registry);

  return renderToStaticMarkup(
    <RegistryContext value={registry}>
      <AppContext value={app}>{children}</AppContext>
    </RegistryContext>
  );
};

describe("uploads", () => {
  it.each([
    ["Kept on a desktop", <Desktop key="desktop" layout="wide" />, true, ""],
    [
      "search on a desktop",
      <Desktop key="desktop" layout="wide" />,
      false,
      "x",
    ],
    ["Kept on a phone", <Phone base={home} key="phone" />, true, ""],
    ["search on a phone", <SearchScreen key="s" onAdd={ignore} />, false, "x"],
  ])("stay visible in %s", (_, screen, kept, query) => {
    const markup = render(screen, (registry) => {
      registry.set(app.openPlace, kept);
      registry.set(app.query, query);
      registry.set(app.transfers, [failedUpload]);
    });

    assert.include(markup, "Uploading nixos-sietch.iso");
    assert.include(markup, "The connection dropped");
  });
});

const upload = (key: number, fileName: string, sending: boolean) => ({
  ...failedUpload,
  file: { ...failedUpload.file, fileName },
  key,
  problem: null,
  sending,
});

describe("upload strips", () => {
  it("show every upload that is sending, whatever its place", () => {
    const markup = render(<Uploads phone={false} />, (registry) => {
      registry.set(app.transfers, [
        upload(1, "a.iso", false),
        upload(2, "b.iso", true),
        upload(3, "c.iso", true),
        upload(4, "d.iso", true),
      ]);
    });

    assert.notInclude(markup, "Uploading a.iso");
    assert.include(markup, "Uploading d.iso");
    assert.include(markup, "1 more waiting");
  });
});

describe("an older version", () => {
  it("keeps its own name in the preview and the delete question", () => {
    const [{ ...newest }] = manual.versions;
    const { ...fields } = manual;

    const version = new Version({
      ...newest,
      fileName: "old-name.pdf",
      number: 1,
    });

    const item = new Item({
      ...fields,
      name: "new-name.pdf",
      versions: [new Version({ ...newest, fileName: "new-name.pdf" }), version],
    });

    const markup = render(
      <>
        <Viewer
          chosen={{ item, version }}
          match={null}
          onClose={ignore}
          onPage={ignore}
          page={1}
        />
        <DeleteDialog onDeleted={ignore} />
      </>,
      (registry) => {
        registry.set(app.listing, {
          items: [item],
          problem: null,
          revision: 1,
        });
        registry.set(app.deleting, { item, version });
      }
    );

    assert.include(markup, "Delete old-name.pdf?");
    assert.notInclude(markup, "new-name.pdf");
  });
});

describe("Waiting", () => {
  it("cannot be used while results are old", () => {
    assert.match(
      renderToStaticMarkup(<Waiting waiting>old</Waiting>),
      /<div aria-busy="true"><div [^>]*inert=""[^>]*>old/u
    );
    assert.notInclude(
      renderToStaticMarkup(<Waiting waiting={false}>new</Waiting>),
      "inert"
    );
  });
});

describe("Sheet", () => {
  it("draws text, never markup", () => {
    assert.include(
      renderToStaticMarkup(<Sheet>{"<b>bold</b>"}</Sheet>),
      "&lt;b&gt;bold&lt;/b&gt;"
    );
  });
});

describe("QrImage", () => {
  it("says so when a link is too long", () => {
    assert.include(
      renderToStaticMarkup(
        <QrImage text={`https://a.example/${"x".repeat(5000)}`} />
      ),
      "too long for a QR code"
    );
    assert.include(
      renderToStaticMarkup(<QrImage text="https://a.example" />),
      "<svg"
    );
  });
});

describe("PageBoundary", () => {
  it("replaces a broken page with a message and a way back", () => {
    const boundary = new PageBoundary({ children: "files" });
    assert.strictEqual(boundary.render(), "files");

    Object.assign(boundary.state, PageBoundary.getDerivedStateFromError());
    const markup = renderToStaticMarkup(boundary.render());

    assert.include(markup, "Something went wrong");
    assert.include(markup, ">Reload</button>");
  });
});
