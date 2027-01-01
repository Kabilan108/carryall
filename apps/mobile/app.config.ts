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
  icon: "./assets/icon.png",
  backgroundColor: "#000000",
  userInterfaceStyle: "dark",
  version: "0.1.0",
  platforms: ["android"],
  scheme: development ? "carryall-dev" : "carryall",
  android: {
    adaptiveIcon: {
      foregroundImage: "./assets/camel.png",
      monochromeImage: "./assets/camel.png",
      backgroundColor: "#000000",
    },
    package: development ? "dev.kabilan.carryall.dev" : "dev.kabilan.carryall",
  },
  plugins: [
    "expo-system-ui",
    [
      "expo-splash-screen",
      {
        backgroundColor: "#000000",
        image: "./assets/camel.png",
        imageWidth: 168,
      },
    ],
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
