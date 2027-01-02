{
  build,
  lib,
  stdenvNoCC,
  callPackage,
  bun,
  coreutils,
  zstd,
  gnutar,
  makeBinaryWrapper,
}:
let
  dependencies = callPackage ./dependencies.nix { };
in
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "carry";
  version = "0.1.1";
  src = callPackage ./source.nix { };

  nativeBuildInputs = [
    bun
    makeBinaryWrapper
  ];

  dontConfigure = true;
  dontStrip = true;

  buildPhase = ''
    runHook preBuild
    export HOME=$TMPDIR
    cp -R --no-preserve=mode ${dependencies}/. .
    substituteInPlace apps/cli/package.json \
      --replace-fail '"version": "${finalAttrs.version}"' '"version": "${finalAttrs.version} (${build})"'
    bun build apps/cli/src/main.ts --compile --bytecode --format=esm --minify --outfile carry
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    install -Dm755 carry $out/bin/carry
    wrapProgram $out/bin/carry --prefix PATH : ${
      lib.makeBinPath [
        coreutils
        gnutar
        zstd
      ]
    }
    runHook postInstall
  '';

  meta = {
    description = "Put files into Carryall and get them back";
    mainProgram = "carry";
    platforms = [ "x86_64-linux" ];
  };
})
