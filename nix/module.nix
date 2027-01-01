{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.services.carryall;
  rule = "OUTPUT -o lo -p tcp --syn -m owner --uid-owner carryall -j REJECT";
  removeRule = ''
    iptables -w -D ${rule} 2>/dev/null || true
    ip6tables -w -D ${rule} 2>/dev/null || true
  '';
in
{
  options.services.carryall = {
    enable = lib.mkEnableOption "Carryall, a private file drop";

    dataDir = lib.mkOption {
      type = lib.types.path;
      default = "/var/lib/carryall";
      description = "Folder for the database and files.";
    };

    port = lib.mkOption {
      type = lib.types.port;
      default = 8347;
      description = "Port on 127.0.0.1 that Tailscale's proxy sends requests to.";
    };

    hosts = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      description = "Host names browsers and the command line may use.";
    };

    self = lib.mkOption {
      type = lib.types.str;
      default = config.networking.hostName;
      defaultText = lib.literalExpression "config.networking.hostName";
      description = "Name shown for files added on this machine without going through Tailscale.";
    };

    deviceNames = lib.mkOption {
      type = lib.types.attrsOf lib.types.str;
      default = { };
      description = "Readable names for Tailscale devices.";
    };

    deviceKinds = lib.mkOption {
      type = lib.types.attrsOf (
        lib.types.enum [
          "desktop"
          "laptop"
          "phone"
          "server"
          "tablet"
        ]
      );
      default = { };
      description = "What each Tailscale device is, which picks its icon on the page.";
    };
  };

  config = lib.mkIf cfg.enable {
    users.users.carryall = {
      isSystemUser = true;
      group = "carryall";
    };
    users.groups.carryall = { };

    networking.firewall = {
      extraCommands = ''
        ${removeRule}
        iptables -w -I ${rule}
        ip6tables -w -I ${rule}
      '';
      extraStopCommands = removeRule;
    };

    systemd.tmpfiles.rules = [ "d ${cfg.dataDir} 0700 carryall carryall -" ];

    systemd.services.carryall = {
      description = "Carryall file drop";
      wantedBy = [ "multi-user.target" ];
      after = [
        "network.target"
        "tailscaled.service"
      ];
      environment = {
        CARRYALL_DATA = cfg.dataDir;
        CARRYALL_DEVICE_KINDS = builtins.toJSON cfg.deviceKinds;
        CARRYALL_DEVICE_NAMES = builtins.toJSON cfg.deviceNames;
        CARRYALL_HOSTS = lib.concatStringsSep "," cfg.hosts;
        CARRYALL_PORT = toString cfg.port;
        CARRYALL_SELF = cfg.self;
      };
      unitConfig.RequiresMountsFor = cfg.dataDir;
      serviceConfig = {
        User = "carryall";
        Group = "carryall";
        ExecStart = lib.getExe pkgs.carryall-server;
        SuccessExitStatus = 130;
        Restart = "on-failure";
        RestartSec = 5;
        MemoryMax = "10G";
        OOMPolicy = "continue";
        CPUWeight = 50;
        UMask = "0077";
        CapabilityBoundingSet = "";
        NoNewPrivileges = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        ReadWritePaths = [ cfg.dataDir ];
        InaccessiblePaths = [
          "-/nix/var/nix/daemon-socket"
          "-/run/dbus"
          "-/run/nscd"
        ];
        ProtectProc = "invisible";
        ProcSubset = "pid";
        SystemCallFilter = "@system-service";
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectClock = true;
        ProtectControlGroups = true;
        ProtectHostname = true;
        ProtectKernelLogs = true;
        ProtectKernelModules = true;
        ProtectKernelTunables = true;
        RestrictNamespaces = true;
        RestrictRealtime = true;
        RestrictSUIDSGID = true;
        LockPersonality = true;
        SystemCallArchitectures = "native";
        RestrictAddressFamilies = [
          "AF_INET"
          "AF_INET6"
          "AF_UNIX"
        ];
        IPAddressDeny = "any";
        IPAddressAllow = "localhost";
      };
    };
  };
}
