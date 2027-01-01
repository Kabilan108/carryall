import fingerprint from "expo/fingerprint";

const { SourceSkips, createFingerprintAsync } = fingerprint;

const result = await createFingerprintAsync(process.cwd(), {
  platforms: ["android"],
  preset: "strict",
  hashAlgorithm: "sha256",
  sourceSkips: SourceSkips.AutolinkingConfigPaths,
  ignorePaths: ["android", "android/**", "modules/**/*.{js,jsx,ts,tsx}"],
  extraSources: [
    { type: "dir", filePath: "modules", reasons: ["local Android modules"] },
    { type: "file", filePath: "app.config.ts", reasons: ["app config"] },
    {
      type: "file",
      filePath: "scripts/dev-apk.ts",
      reasons: ["build command"],
    },
  ],
});

const required = [
  "expoConfig",
  "expoAutolinkingConfig:android",
  "rncoreAutolinkingConfig:android",
];

if (
  required.every((id) =>
    result.sources.some(
      (source) =>
        source.type === "contents" && source.id === id && source.hash !== null
    )
  )
) {
  process.stdout.write(result.hash);
} else {
  process.stderr.write(
    "Expo did not resolve the Android config and native dependencies.\n"
  );
  process.exitCode = 1;
}
