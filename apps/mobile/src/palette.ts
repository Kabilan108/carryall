export interface Theme {
  readonly accent: string;
  readonly amber: string;
  readonly dim: string;
  readonly ink: string;
  readonly light: boolean;
  readonly line: string;
  readonly onAccent: string;
  readonly page: string;
  readonly panel: string;
  readonly paper: string;
  readonly raise: string;
  readonly red: string;
  readonly selection: string;
  readonly track: string;
  readonly well: string;
}

export type Palette = "accent1" | "accent2" | "neutral1" | "neutral2";

export const black: Theme = {
  accent: "#f5f5f5",
  amber: "#efbb55",
  dim: "#a3a3a3",
  ink: "#f5f5f5",
  light: false,
  line: "#2b2b2b",
  onAccent: "#000000",
  page: "#000000",
  panel: "#101010",
  paper: "#242424",
  raise: "#242424",
  red: "#ff8078",
  selection: "#f5f5f555",
  track: "#a3a3a3",
  well: "#171717",
};

export const materialYou = (
  light: boolean,
  tone: (palette: Palette, tone: number) => string
): Theme => {
  const pick = (palette: Palette, day: number, night: number) =>
    tone(palette, light ? day : night);

  const accent = pick("accent1", 40, 80);

  return {
    accent,
    amber: light ? "#775600" : "#efbb55",
    dim: pick("neutral2", 30, 70),
    ink: pick("neutral1", 10, 90),
    light,
    line: pick("neutral2", 80, 35),
    onAccent: pick("accent1", 100, 20),
    page: pick("neutral1", 98, 6),
    panel: pick("neutral1", 94, 12),
    paper: pick("neutral1", 99, 25),
    raise: pick("accent2", 90, 25),
    red: light ? "#ba1a1a" : "#ffb4ab",
    selection: `${accent}55`,
    track: pick("accent1", 50, 50),
    well: pick("neutral1", 92, 17),
  };
};
