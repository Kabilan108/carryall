import { assert, describe, it } from "@effect/vitest";

import type { Theme } from "../src/palette.ts";
import { black, materialYou } from "../src/palette.ts";

const grey = (tone: number) => {
  const y = tone > 8 ? ((tone + 16) / 116) ** 3 : tone / 903.3;
  const channel = y <= 0.0031308 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055;

  const hex = Math.round(channel * 255)
    .toString(16)
    .padStart(2, "0");

  return `#${hex.repeat(3)}`;
};

const luminance = (color: string) => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255;

    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

const contrast = (one: string, two: string) => {
  const a = luminance(one) + 0.05;
  const b = luminance(two) + 0.05;

  return Math.max(a, b) / Math.min(a, b);
};

const selected = (selection: string, surface: string) => {
  const alpha = Number.parseInt(selection.slice(7), 16) / 255;

  const channels = [1, 3, 5].map((start) => {
    const over = Number.parseInt(selection.slice(start, start + 2), 16);
    const under = Number.parseInt(surface.slice(start, start + 2), 16);

    return Math.round(over * alpha + under * (1 - alpha))
      .toString(16)
      .padStart(2, "0");
  });

  return `#${channels.join("")}`;
};

const name = (palette: string, tone: number) => `${palette} ${tone}`;

const themes: readonly (readonly [string, Theme])[] = [
  ["Black", black],
  ["light Material You", materialYou(true, (_, tone) => grey(tone))],
  ["dark Material You", materialYou(false, (_, tone) => grey(tone))],
];

describe("themes", () => {
  it.each(themes)("keeps %s readable", (_, theme) => {
    for (const text of ["ink", "dim", "red", "amber"] as const) {
      for (const surface of [
        "page",
        "panel",
        "paper",
        "well",
        "raise",
      ] as const) {
        assert.isAtLeast(
          contrast(theme[text], theme[surface]),
          4.5,
          `${text} on ${surface}`
        );
      }
    }

    for (const field of ["panel", "well"] as const) {
      const highlight = selected(theme.selection, theme[field]);
      assert.isAtLeast(contrast(theme.ink, highlight), 4.5);
      assert.isAtLeast(contrast(highlight, theme[field]), 1.5);
    }

    assert.isAtLeast(contrast(theme.onAccent, theme.accent), 4.5);
    assert.isAtLeast(
      contrast(theme.ink, theme.track),
      theme === black ? 2.3 : 3
    );
    assert.isAtLeast(contrast(theme.track, theme.panel), 3);
  });

  it("keeps the default page black and picks system tones by mode", () => {
    assert.strictEqual(black.page, "#000000");
    assert.isFalse(black.light);

    assert.strictEqual(materialYou(true, name).page, "neutral1 98");
    assert.strictEqual(materialYou(false, name).page, "neutral1 6");
    assert.strictEqual(materialYou(true, name).accent, "accent1 40");
    assert.strictEqual(materialYou(false, name).accent, "accent1 80");
  });
});
