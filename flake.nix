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
    in
    {
      overlays.default = final: _: {
        carry = final.callPackage ./nix/cli.nix { };
        carryall-server = final.callPackage ./nix/server.nix { };
      };

      nixosModules.default = ./nix/module.nix;

      packages.x86_64-linux =
        let
          pkgs = nixpkgs.legacyPackages.x86_64-linux;
        in
        {
          carry = pkgs.callPackage ./nix/cli.nix { };
          carryall-server = pkgs.callPackage ./nix/server.nix { };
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
