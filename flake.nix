{
  description = "Carryall: a private file drop for your own machines";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      forAllSystems =
        f:
        nixpkgs.lib.genAttrs [
          "x86_64-linux"
          "aarch64-linux"
        ] (system: f nixpkgs.legacyPackages.${system});
      date = builtins.match "(.{4})(.{2})(.{2}).*" self.lastModifiedDate;
      commit = self.shortRev or self.dirtyShortRev or "unknown commit";
      build = "${commit}, ${nixpkgs.lib.concatStringsSep "-" date}";
    in
    {
      overlays.default = final: _: {
        carry = final.callPackage ./nix/cli.nix { inherit build; };
        carryall-server = final.callPackage ./nix/server.nix { inherit build; };
      };

      nixosModules.default = ./nix/module.nix;

      packages.x86_64-linux =
        let
          pkgs = nixpkgs.legacyPackages.x86_64-linux;
        in
        {
          carry = pkgs.callPackage ./nix/cli.nix { inherit build; };
          carryall-server = pkgs.callPackage ./nix/server.nix { inherit build; };
          default = self.packages.x86_64-linux.carry;
        };

      checks.x86_64-linux.service = nixpkgs.legacyPackages.x86_64-linux.callPackage ./nix/test.nix {
        inherit self;
      };

      devShells = forAllSystems (
        pkgs:
        let
          default = pkgs.mkShell {
            packages = [
              pkgs.bun
              pkgs.nodejs_24
              pkgs.poppler-utils
              pkgs.tesseract
              pkgs.vips
              pkgs.ffmpeg-headless
              pkgs.libarchive
              pkgs.zstd
            ];
            shellHook = ''
              export PATH="$PWD/node_modules/.bin:$PATH"
            '';
          };
        in
        {
          inherit default;
        }
        // pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isx86_64 {
          android =
            let
              androidPkgs = import nixpkgs {
                system = pkgs.stdenv.hostPlatform.system;
                config = {
                  allowUnfree = true;
                  android_sdk.accept_license = true;
                };
              };
              android = androidPkgs.androidenv.composeAndroidPackages {
                platformVersions = [ "37.0" ];
                buildToolsVersions = [
                  "36.0.0"
                  "37.0.0"
                ];
                cmakeVersions = [ "3.22.1" ];
                includeNDK = true;
                ndkVersions = [ "27.1.12297006" ];
              };
            in
            pkgs.mkShell {
              inputsFrom = [ default ];
              packages = [
                android.androidsdk
                pkgs.jdk17
                pkgs.util-linux
              ];
              shellHook = ''
                export JAVA_HOME=${pkgs.jdk17}
                export ANDROID_HOME=${android.androidsdk}/libexec/android-sdk
                export ANDROID_SDK_ROOT="$ANDROID_HOME"
                export GRADLE_OPTS="''${GRADLE_OPTS:-} -Dorg.gradle.project.android.aapt2FromMavenOverride=$ANDROID_HOME/build-tools/37.0.0/aapt2 -Dorg.gradle.project.android.builder.sdkDownload=false"
              '';
            };
        }
      );

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
