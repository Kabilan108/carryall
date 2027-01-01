{ self, pkgs }:
(pkgs.extend self.overlays.default).testers.runNixOSTest {
  name = "carryall";

  nodes.machine =
    { pkgs, ... }:
    {
      imports = [ self.nixosModules.default ];

      services.carryall = {
        enable = true;
        hosts = [ "localhost" ];
        self = "machine";
        deviceKinds.machine = "server";
      };

      systemd.services.carryall.environment.CARRYALL_MIN_FREE_BYTES = "1000000";

      environment.variables.CARRYALL_URL = "http://localhost:8347";
      environment.systemPackages = [
        pkgs.carry
        pkgs.jq
        pkgs.ghostscript
        pkgs.imagemagick
        pkgs.python3
      ];

      virtualisation.memorySize = 4096;
      virtualisation.cores = 4;
    };

  testScript = ''
    import json

    machine.wait_for_unit("carryall.service")
    machine.wait_for_open_port(8347)

    build = r"0\.1\.0 \([0-9a-f]{7,}(-dirty)?, [0-9]{4}-[0-9]{2}-[0-9]{2}\)"
    machine.succeed(f"carry --version | grep -E '{build}'")
    machine.succeed(f"carry status | grep -E '{build}'")
    machine.succeed("curl -sf http://localhost:8347/api/status | jq -e '.deviceKinds.machine == \"server\"'")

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

    machine.succeed("systemd-run --unit other python3 -m http.server 9000 --bind 127.0.0.1")
    machine.wait_for_open_port(9000)
    machine.succeed("curl -sf http://127.0.0.1:9000/")
    machine.fail("runuser -u carryall -- curl -sf --max-time 5 http://127.0.0.1:9000/")
    inside = "nsenter -t $(systemctl show -P MainPID carryall) -m "
    machine.fail(inside + "ls /nix/var/nix/daemon-socket/socket")

    machine.succeed("systemctl restart carryall.service")
    machine.wait_for_open_port(8347)
    machine.succeed("carry get large --to /tmp/again.bin && cmp /tmp/large.bin /tmp/again.bin")
    machine.succeed("systemctl stop carryall.service")
    assert "failed" not in machine.execute("systemctl is-failed carryall.service")[1]
    print(machine.succeed("systemd-analyze security carryall.service --no-pager | tail -1"))
  '';
}
