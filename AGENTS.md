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
