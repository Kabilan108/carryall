{
  build,
  lib,
  stdenvNoCC,
  callPackage,
  bun,
  nodejs_24,
  makeBinaryWrapper,
  makeFontsConf,
  coreutils,
  ffmpeg-headless,
  gyre-fonts,
  libarchive,
  liberation_ttf,
  noto-fonts-cjk-sans,
  poppler-utils,
  tesseract,
  vips,
}:
let
  dependencies = callPackage ./dependencies.nix { };
  fonts = makeFontsConf {
    fontDirectories = [
      gyre-fonts
      liberation_ttf
      noto-fonts-cjk-sans
    ];
  };
in
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "carryall-server";
  version = "0.1.1";
  src = callPackage ./source.nix { };

  nativeBuildInputs = [
    bun
    makeBinaryWrapper
    nodejs_24
  ];

  dontConfigure = true;

  buildPhase = ''
    runHook preBuild
    export HOME=$TMPDIR
    cp -R --no-preserve=mode ${dependencies}/. .
    substituteInPlace apps/server/package.json \
      --replace-fail '"version": "${finalAttrs.version}"' '"version": "${finalAttrs.version} (${build})"'
    bun build apps/server/src/main.ts --target bun --outfile server.js
    (cd apps/web && node node_modules/vite/bin/vite.js build)
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    install -Dm644 server.js $out/share/carryall/server.js
    cp -R apps/web/dist $out/share/carryall/web
    makeWrapper ${lib.getExe bun} $out/bin/carryall-server \
      --add-flags $out/share/carryall/server.js \
      --set-default CARRYALL_WEB_DIR $out/share/carryall/web \
      --set FONTCONFIG_FILE ${fonts} \
      --prefix PATH : ${
        lib.makeBinPath [
          coreutils
          ffmpeg-headless
          libarchive
          poppler-utils
          (tesseract.override { enableLanguages = [ "eng" ]; })
          vips
        ]
      }
    runHook postInstall
  '';

  meta = {
    description = "A private file drop for your own machines";
    mainProgram = "carryall-server";
    platforms = [ "x86_64-linux" ];
  };
})
