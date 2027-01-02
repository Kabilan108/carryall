{ lib }:
lib.fileset.toSource {
  root = ../.;
  fileset =
    lib.fileset.difference
      (lib.fileset.unions [
        ../apps
        ../package.json
        ../packages
        ../tsconfig.base.json
      ])
      (
        lib.fileset.unions [
          ../apps/server/dev
          ../apps/mobile
        ]
      );
}
