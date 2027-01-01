# Carryall

A private file drop for your own machines. Put something in from a laptop, a server, a coding agent or a browser, and every other machine has it by link. It is reachable only over Tailscale.

- `docs/plan.md` has the decisions and what comes later.
- `docs/behavior.md` says exactly what it does.
- [Android](docs/app.md) covers sharing, browsing and saving files on a phone.
- `docs/agents.md` shows agents how to use the `carry` command.
- `AGENTS.md` has the code layout and rules.

## Work on it

```sh
direnv allow
bun install
bun run check
```

To run it:

```sh
bun run dev
```

This starts the server and the page together and prints their address. It is the machine's Tailscale address, so a phone on the same tailnet can open it too. Without Tailscale it is `127.0.0.1`. Saving a file updates the page or restarts the server.

The first run fills it with about 40 sample files from the past weeks. They are normal files: change or delete anything. `bun run dev --fresh` deletes everything and makes new samples, and `bun run dev --fresh --empty` starts with nothing.

Each checkout has its own port and keeps its data in `.data`, so several worktrees can run at once:

```sh
git worktree add -b my-change ../carryall-my-change
cd ../carryall-my-change && direnv allow && bun install && bun run dev
```

T3 Code does the setup itself when it makes a worktree (`t3.json`).

## Android

Run `direnv exec . bun run dev:android --emulator emulator-5554` with your emulator's serial. Install the printed APK, then open the development link on that emulator. Use a separate emulator for each active checkout.

See [Android development](docs/android-dev.md) for the Nix shell, shared build cache and native tests. The [performance checks](docs/android-performance.md) cover scrolling, startup, preview latency and upload memory with repeatable sample files.

## Install it

The flake has `overlays.default` (`carry` and `carryall-server`) and `nixosModules.default` (`services.carryall`). `nix build .#checks.x86_64-linux.service` starts the installed service in a virtual machine and uses it.

## Ship a change

The command line and server use the commit and date to tell builds apart.

1. Merge to `main`.
2. Run `nix flake update carryall` in the flake that installs it, then deploy.
3. Compare `carry --version` on each machine with `carry status`, which shows the server's version. Both should show the commit you merged.
