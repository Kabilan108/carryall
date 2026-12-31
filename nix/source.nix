{ lib }:
lib.fileset.toSource {
  root = ../.;
  fileset = (
    lib.fileset.unions [
      ../apps
      ../package.json
      ../packages
      ../tsconfig.base.json
    ]
  );
}
