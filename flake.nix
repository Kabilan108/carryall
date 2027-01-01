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

      devShells = forAllSystems (pkgs: {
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
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
