import { Carryall } from "@carryall/client/api";
import { createApp } from "@carryall/client/state/app";
import { closeCrop } from "@carryall/client/view/crop";
import { foundFiles } from "@carryall/client/view/search";
import {
  Box,
  Item,
  ItemId,
  Match,
  SearchHit,
  Sha256,
  Version,
} from "@carryall/contracts/domain";
import { RegistryProvider } from "@effect/atom-react";
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { renderToStaticMarkup } from "react-dom/server";

import { AppContext } from "./hooks.ts";
import { Days } from "./list.tsx";
import { Cropped } from "./picture.tsx";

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
      from: "jacurutu",
      mediaType: "application/pdf",
      number: 2,
      pageCount: 4,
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

const ignore = () => {
  assert.isTrue(true);
};

const app = createApp({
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
          found={
            new Map(
              foundFiles([manual], [hit]).map((found) => [found.item.id, found])
            )
          }
          groups={[{ day: 0, items: [manual], name: "Today", note: "" }]}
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
