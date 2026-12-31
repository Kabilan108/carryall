{ self, testers }:
testers.runNixOSTest {
  name = "carryall";

  nodes.machine =
    { pkgs, ... }:
    {
      imports = [ self.nixosModules.default ];
      nixpkgs.overlays = [ self.overlays.default ];

      services.carryall = {
        enable = true;
        hosts = [ "localhost" ];
        self = "machine";
      };

      systemd.services.carryall.environment.CARRYALL_MIN_FREE_BYTES = "1000000";

      environment.variables.CARRYALL_URL = "http://localhost:8347";
      environment.systemPackages = [
        pkgs.carry
        pkgs.jq
        pkgs.ghostscript
        pkgs.imagemagick
      ];

      virtualisation.memorySize = 4096;
      virtualisation.cores = 4;
    };

  testScript = ''
    import json

    machine.wait_for_unit("carryall.service")
    machine.wait_for_open_port(8347)

    machine.succeed("dd if=/dev/urandom of=/tmp/large.bin bs=1M count=200")
    machine.succeed("carry put /tmp/large.bin --as large --keep")
    machine.succeed("carry get large --to /tmp/copy.bin && cmp /tmp/large.bin /tmp/copy.bin")

    machine.succeed("printf '%%!PS\n/Helvetica findfont 24 scalefont setfont 72 600 moveto (relay timeout set) show showpage' > /tmp/a.ps && ps2pdf -dEmbedAllFonts=false /tmp/a.ps /tmp/wiring.pdf")
    machine.succeed("magick -size 900x300 xc:white -font $(magick -list font | grep -m1 glyphs | cut -d: -f2) -pointsize 48 -annotate +60+150 'Gateway timeout' /tmp/shot.png")
    machine.succeed("carry put /tmp/wiring.pdf && carry put /tmp/shot.png")
    machine.wait_until_succeeds("test $(carry find timeout --json | jq length) = 2", timeout=120)

    items = json.loads(machine.succeed("curl -sf http://localhost:8347/api/items"))["items"]
    for item in items[:2]:
        machine.wait_until_succeeds(f"curl -sf http://localhost:8347/api/items/{item['id']}/versions/1/thumbnail -o /tmp/{item['name']}.webp", timeout=120)
    machine.succeed("magick /tmp/wiring.pdf.webp -format '%[fx:minima]' info: | awk '{exit !($1 < 0.5)}'")

    machine.succeed("curl -sf http://localhost:8347/ | grep -q '<title>Carryall'")
    machine.fail("curl -sf -H 'Host: elsewhere.example' http://localhost:8347/")

    machine.succeed("systemctl restart carryall.service")
    machine.wait_for_open_port(8347)
    machine.succeed("carry get large --to /tmp/again.bin && cmp /tmp/large.bin /tmp/again.bin")
    machine.succeed("systemctl stop carryall.service")
    assert "failed" not in machine.execute("systemctl is-failed carryall.service")[1]
    print(machine.succeed("systemd-analyze security carryall.service --no-pager | tail -1"))
  '';
}
