# F01 — Monorepo scaffold + @augdeck/shared

Phase: 0 · Depends on: — · Parallel with: — (blocks everything)
Contracts: C1, C4 (shapes), C5 (paths) · Ownership: **repo root**, `packages/**`, `scripts/**` (the only feature with root ownership)

## Goal

Monorepo building with the three packages, complete protocol types/schemas in `@augdeck/shared`, daemon and "hello" UI connected over WS.

## Scope

- Root: `package.json` (workspaces, scripts `dev`/`build`/`test`), `pnpm-workspace.yaml`, `tsconfig.base.json` (strict/ESM), `.gitignore`, vitest workspace.
- `packages/shared`: `constants.ts` (ports/paths/env from CONVENTIONS), `types.ts` (Session, MetricsRow — C4), `protocol.ts` (zod for ALL C1 messages, client and server, + envelope + inferred types), `fixtures/` (≥1 valid and 1 invalid golden per main message: hello, attach, pty.input, session.create, ask.created, ask.resolve, panel.upsert, session.upsert).
- `packages/daemon`: bin `augdeckd` — hono + @hono/node-server on `127.0.0.1:${AUGDECK_PORT}`, `GET /healthz` → `{ok:true,version}`, WS upgrade on `/ws` that answers `hello.client` with `hello` (empty lists), pino logger. Empty route stubs `/hooks/:event` (200 `{}`) and `/mcp` (501).
- `packages/ui`: Vite React TS; connects to the WS, validates `hello` with the shared zod, shows "connected · 0 sessions" and connection state (reconnect with backoff 1s→10s).
- `scripts/dev.sh` (or a pnpm script with `concurrently`): daemon + vite together.

Out of scope: PTY, real MCP, Dockview, any product feature.

## Acceptance

1. `pnpm i && pnpm -w build && pnpm -w test` green (tests: fixtures validate/fail against the schemas; envelope roundtrip).
2. `pnpm dev` → `curl localhost:7777/healthz` ok; UI on :5173 shows "connected · 0 sessions".
3. Kill the daemon → UI shows disconnected and reconnects on its own when it comes back.
4. `tsc` with no errors under strict in all packages; no protocol type declared outside shared.
