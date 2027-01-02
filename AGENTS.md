# Carryall

A private file drop for one person's machines, reachable only over Tailscale. Read `docs/behavior.md` before changing behavior.

## Where code goes

- `packages/contracts`: API, data types, errors and route paths. No logic.
- `packages/client`: everything a client does that isn't drawing: API client, uploads, state, grouping, filters, labels. The page, the command line and a future React Native app share it, so it must not import Node, Bun, the DOM or React DOM. Platform work comes in as arguments or services.
- `apps/server`, `apps/cli`, `apps/web`: platform code only. If a second client would need it, move it to `packages/client`.

There are no barrel files. Import `@carryall/client/api`, not `@carryall/client`.

## Rules

- Effect 4.2.2. Its own docs are in `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs`. Use them, not memory.
- No comments in code. `SAFETY:` notes on type assertions are the only exception. Don't disable a lint rule without a reason on the same line, and prefer fixing the code.
- Validate anything from outside with `Schema`. Errors are `Schema.TaggedError`.
- Use Effect's `Clock`, never `Date.now`, so tests can move time.
- Tests use `@effect/vitest`, real SQLite and real temporary folders. No module mocks.
- Build what `docs/behavior.md` says and nothing more. No unused options, helpers or fallbacks.

## Commands

Run through the dev shell: `direnv exec . bun run check` (typecheck, lint, test), or `typecheck`, `lint`, `test`, `fix` alone.

## Android installs

Read `docs/android-release.md` before building a release APK or putting any build on a phone. Each app has its own package and data.

- **Carryall Dev** goes on an emulator, for everyday work and automated checks.
- **Carryall Preview** goes on the user's own phone. "Try it on my phone" always means Preview.
- **Carryall** is the live app. Build or publish it only when the user explicitly asks for a production release. That request is what `--confirm-live` confirms.

Feature testing leaves the installed Carryall app, its data and the live `carryall-app` alias untouched.

## Try it in a worktree

Use a worktree for each change. T3 Code sets up the ones it makes. In any other, run `direnv allow && direnv exec . bun install` first.

- `direnv exec . bun run dev` runs this checkout's server and page with sample files and prints the address. Running it again prints the address of the one already running.
- It stays in the foreground. Run it in the background or in tmux, and stop it when you're done.
- Use it for browser checks and for `carry`: `CARRYALL_URL=<address> bun apps/cli/src/main.ts <command>`. Never test against the installed Carryall.
- The data in `.data` is throwaway. `--fresh` starts over, for example after changing a migration or once samples have expired.
- When a feature needs a kind of file the samples lack, add it to `apps/server/dev/samples.ts`. Keep names and contents made up.
