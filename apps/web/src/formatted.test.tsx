import { assert, describe, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { Formatted } from "./formatted.tsx";

const markdown = (text: string) =>
  renderToStaticMarkup(
    <Formatted complete fallback={null} format="markdown" text={text} />
  );

describe("formatted files", () => {
  it("never load pictures, run HTML or follow script links", () => {
    const html = markdown(
      '![plan](https://example.com/a.png) <img src="x" onerror="alert(1)"> [go](javascript:alert(1)) [near](./notes.md)'
    );

    assert.notInclude(html, "<img");
    assert.notInclude(html, "<a ");
    assert.include(html, "plan");
    assert.include(html, "near");
  });

  it("keep web links and checklists", () => {
    const html = markdown("- [x] [docs](https://example.com)");

    assert.include(html, 'href="https://example.com"');
    assert.include(html, 'rel="noopener noreferrer"');
    assert.include(html, "checked");
  });

  it("say when only part of a Markdown file is shown", () => {
    const html = renderToStaticMarkup(
      <Formatted
        complete={false}
        fallback={null}
        format="markdown"
        text="# Cut"
      />
    );

    assert.include(html, "Only part of this file is shown");
  });

  it("fall back to the text when a table can’t be read", () => {
    const html = renderToStaticMarkup(
      <Formatted complete fallback="as text" format="csv" text={"a\0b"} />
    );

    assert.strictEqual(html, "as text");
  });
});
