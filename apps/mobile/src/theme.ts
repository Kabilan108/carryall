import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import type { EventSubscription } from "expo";
import { requireNativeModule } from "expo";
import { useEffect } from "react";
import { Appearance, AppState } from "react-native";

import type { Palette, Theme } from "./palette.ts";
import { black, materialYou } from "./palette.ts";

interface NativeTheme {
  readonly addListener: (
    name: "onChange",
    listener: () => void
  ) => EventSubscription;
  readonly dynamic: () => boolean;
  readonly materialYou: () => boolean;
  readonly night: () => boolean;
  readonly setLightNavigation: (light: boolean) => Promise<void>;
  readonly setMaterialYou: (on: boolean) => void;
  readonly tone: (palette: Palette, tone: number) => string;
}

const native = requireNativeModule<NativeTheme>("CarryallTheme");

export const fonts = {
  bold: "HankenGrotesk_700Bold",
  medium: "HankenGrotesk_500Medium",
  regular: "HankenGrotesk_400Regular",
};

export const hasMaterialYou = native.dynamic();

export const usesMaterialYou = Atom.writable(
  () => hasMaterialYou && native.materialYou(),
  (ctx, on: boolean) => {
    native.setMaterialYou(on);
    ctx.setSelf(on);
  }
);

const readSystem = () =>
  materialYou(!native.night(), (palette, tone) => native.tone(palette, tone));

const theme = Atom.make((get): Theme => {
  if (!get(usesMaterialYou)) {
    return black;
  }

  const subscription = native.addListener("onChange", () => {
    get.setSelf(readSystem());
  });

  get.addFinalizer(() => {
    subscription.remove();
  });

  return readSystem();
});

export const useTheme = () => useAtomValue(theme);

export const useSystemAppearance = () => {
  const { light } = useTheme();
  const follow = useAtomValue(usesMaterialYou);

  useEffect(() => {
    const apply = () => {
      Appearance.setColorScheme(follow ? "auto" : "dark");
      void native.setLightNavigation(light);
    };

    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        apply();
      }
    });

    apply();

    return () => {
      subscription.remove();
    };
  }, [follow, light]);
};
