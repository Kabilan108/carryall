{
  lib,
  stdenvNoCC,
  bun,
}:
stdenvNoCC.mkDerivation {
  pname = "carryall-dependencies";
  version = "0.1.0";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../bun.lock
      ../package.json
      (lib.fileset.fileFilter (file: file.name == "package.json") ../apps)
      (lib.fileset.fileFilter (file: file.name == "package.json") ../packages)
    ];
  };

  nativeBuildInputs = [ bun ];

  dontConfigure = true;
  dontFixup = true;

  buildPhase = ''
    runHook preBuild
    export HOME=$TMPDIR
    bun install --frozen-lockfile --ignore-scripts --no-progress
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p $out
    find . -name node_modules -prune -exec cp -R --parents {} $out \;
    runHook postInstall
  '';

  outputHashMode = "recursive";
  outputHash = "sha256-ARN+4vZqIaG8Epm63T4G0O5DpdLOIxyFMbterbv8gew=";
}
