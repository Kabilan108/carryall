import { env } from "node:process";

import { Schema } from "effect";
import type { ExpoConfig } from "expo/config";

const variant = Schema.decodeUnknownSync(
  Schema.Literals(["development", "production"])
)(env.APP_VARIANT ?? "development");

const development = variant === "development";

const config: ExpoConfig = {
  name: development ? "Carryall Dev" : "Carryall",
  slug: "carryall",
  version: "0.1.0",
  platforms: ["android"],
  scheme: development ? "carryall-dev" : "carryall",
  android: {
    package: development ? "dev.kabilan.carryall.dev" : "dev.kabilan.carryall",
  },
  plugins: [
    [
      "expo-dev-client",
      {
        addGeneratedScheme: false,
        toolsButton: false,
        skipOnboarding: true,
        showMenuAtLaunch: false,
      },
    ],
    [
      "expo-build-properties",
      { android: { usesCleartextTraffic: development } },
    ],
    [
      "expo-audio",
      { recordAudioAndroid: false, enableBackgroundPlayback: false },
    ],
    "expo-video",
    "expo-font",
    "expo-image",
    "expo-document-picker",
  ],
};

export default config;
