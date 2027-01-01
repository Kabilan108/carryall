# Carryall

A private file drop for your own machines. Put something in from a laptop, a server, a coding agent or a browser, and every other machine has it by link. It is reachable only over Tailscale.

- `docs/plan.md` has the decisions and what comes later.
- `docs/behavior.md` says exactly what it does.
- `docs/agents.md` shows agents how to use the `carry` command.
- `AGENTS.md` has the code layout and rules.

## Work on it

```sh
direnv allow
bun install
bun run check
```

To run it, build the page, then start the server:

```sh
(cd apps/web && bunx vite build)
CARRYALL_DATA=/tmp/carryall CARRYALL_SELF=laptop CARRYALL_WEB_DIR=$PWD/apps/web/dist bun apps/server/src/main.ts
CARRYALL_URL=http://127.0.0.1:8347 bun apps/cli/src/main.ts put README.md
```

While changing the page, `cd apps/web && bunx vite` sends API calls to that server.

## Install it

The flake has `overlays.default` (`carry` and `carryall-server`) and `nixosModules.default` (`services.carryall`). `nix build .#checks.x86_64-linux.service` starts the installed service in a virtual machine and uses it.

## Ship a change

There are no tags or releases. The commit and date in the version tell builds apart.

1. Merge to `main`.
2. Run `nix flake update carryall` in the flake that installs it, then deploy.
3. Compare `carry --version` on each machine with `carry status`, which shows the server's version. Both should show the commit you merged.
