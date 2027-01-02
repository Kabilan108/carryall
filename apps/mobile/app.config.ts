import { env } from "node:process";

import { Schema } from "effect";
import type { ExpoConfig } from "expo/config";

import packageJson from "./package.json" with { type: "json" };

const identity = {
  development: {
    name: "Carryall Dev",
    scheme: "carryall-dev",
    package: "dev.kabilan.carryall.dev",
  },
  preview: {
    name: "Carryall Preview",
    scheme: "carryall-preview",
    package: "dev.kabilan.carryall.preview",
  },
  production: {
    name: "Carryall",
    scheme: "carryall",
    package: "dev.kabilan.carryall",
  },
};

const origin = Schema.String.check(
  Schema.isPattern(/^https?:\/\/[a-zA-Z0-9.-]+(?::[1-9]\d*)?$/u),
  Schema.makeFilter((value) => {
    const url = URL.parse(value);

    return (
      url?.origin === value &&
      url.hostname.length <= 253 &&
      url.hostname
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))
    );
  })
);

const code = Schema.String.check(
  Schema.isPattern(/^[1-9]\d*$/u),
  Schema.makeFilter((value) => Number(value) <= 2_100_000_000)
);

export const Release = Schema.Union([
  Schema.Struct({
    APP_VARIANT: Schema.Literal("preview"),
    ANDROID_VERSION_CODE: code,
    EXPO_PUBLIC_CARRYALL_URL: origin.check(
      Schema.isPattern(
        /^https?:\/\/(?:127\.0\.0\.1|localhost|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}):\d+$/u
      )
    ),
  }),
  Schema.Struct({
    APP_VARIANT: Schema.Literal("production"),
    ANDROID_VERSION_CODE: code,
    EXPO_PUBLIC_CARRYALL_URL: origin.check(
      Schema.isPattern(/^https:/u),
      Schema.makeFilter(
        (value) =>
          !/(?:^127\.\d+\.\d+\.\d+$|^0\.0\.0\.0$|(?:^|\.)localhost$)/u.test(
            URL.parse(value)?.hostname ?? ""
          )
      )
    ),
  }),
]);

const Development = Schema.Struct({
  APP_VARIANT: Schema.Literal("development"),
});

export const appConfig = (
  build: typeof Development.Type | typeof Release.Type
) => {
  const variant = build.APP_VARIANT;
  const app = identity[variant];

  const versionCode =
    variant === "development" ? 0 : Number(build.ANDROID_VERSION_CODE);

  return {
    name: app.name,
    slug: "carryall",
    icon: "./assets/icon.png",
    backgroundColor: "#000000",
    userInterfaceStyle: "dark",
    version: packageJson.version,
    platforms: ["android"],
    scheme: app.scheme,
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/camel.png",
        monochromeImage: "./assets/camel.png",
        backgroundColor: "#000000",
      },
      package: app.package,
      ...(versionCode && { versionCode }),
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
        { android: { usesCleartextTraffic: variant !== "production" } },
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
  } satisfies ExpoConfig;
};

const config = () =>
  appConfig(
    Schema.decodeUnknownSync(Schema.Union([Development, Release]))({
      APP_VARIANT: env.APP_VARIANT ?? "development",
      ANDROID_VERSION_CODE: env.ANDROID_VERSION_CODE,
      EXPO_PUBLIC_CARRYALL_URL: env.EXPO_PUBLIC_CARRYALL_URL,
    })
  );

export default config;
