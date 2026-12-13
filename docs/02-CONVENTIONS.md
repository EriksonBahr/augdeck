# 02 — Conventions (mandatory reading for every subagent)

## Monorepo

```
<ROOT>/
  package.json            # pnpm workspaces, scripts: dev/build/test
  pnpm-workspace.yaml
  tsconfig.base.json      # strict, ESM, target node22/es2023
  packages/
    shared/               # @augdeck/shared — types, zod schemas, constants, fixtures
    daemon/               # @augdeck/daemon — augdeckd (bin: augdeckd)
    ui/                   # @augdeck/ui — Vite + React
  plugin/                 # Claude Code plugin "augdeck" (hooks/, skills/, .mcp.json)
  scripts/                # dev helpers, smoke, node-pty fix
  docs/                   # this specification
```

## Locked stack (do not add libs outside this list; exceptions only if listed in the feature itself)

| Area | Lib | Note |
|---|---|---|
| Runtime | Node ≥22 LTS, pnpm ≥9 | node-pty is native: pin Node 22 |
| Daemon HTTP | `hono` + `@hono/node-server` | routes: /healthz, /hooks/:event, /mcp, /ws |
| WebSocket | `ws` | manual upgrade on the http server |
| PTY | `node-pty` | |
| Headless terminal | `@xterm/headless` + `@xterm/addon-serialize` | in the daemon |
| Terminal UI | `@xterm/xterm` + addons `webgl`, `fit`, `search`, `web-links`, `serialize` | scoped `@xterm/*` packages |
| MCP | `@modelcontextprotocol/sdk` (latest) | streamable HTTP transport |
| DB | `better-sqlite3` | WAL; migrations via `PRAGMA user_version` |
| Validation | `zod` | at ALL edges (WS in, hooks in, MCP in) |
| Log | `pino` | daemon; level via `LOG_LEVEL` |
| UI base | `react@19`, `react-dom`, `vite`, `zustand` | |
| Docking | `dockview@3` | 8.x moves the React bindings to `dockview-react`, adds 58 kB gzip and hangs the shell tests under jsdom |
| App-panel frame | `preact@10`, `htm` | inlined as UMD builds; 11 ships ESM only and changes the byte counts in C3 |
| Palette | `cmdk` | |
| Markdown | `react-markdown` + `remark-gfm` | sanitized |
| Mermaid | `mermaid` | lazy import; layout, look and node sizing pinned in `mermaid-loader.ts` |
| Diff | `diff2html` | |
| Fonts | `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono` | SIL OFL 1.1; bundled, no network at run time (F42) |
| Tests | `vitest` (+ `@testing-library/react` for component logic) | `jsdom@29`: 31 needs Node ≥22.22.2 |
| End to end | `@playwright/test` + `playwright-bdd` | Gherkin in `e2e/features`; pinned together, bddgen follows Playwright's minor |

## Code patterns

- TypeScript strict, pure ESM (`"type": "module"`), no unjustified `any`.
- **Protocol types come exclusively from `@augdeck/shared`** (`protocol.ts`, `types.ts`, `constants.ts`). Never redeclare shapes locally.
- Every message that crosses a process is validated with zod on input; invalid payload = log warn + discard, never crash.
- Handlers (WS/hook/MCP) never throw an uncaught exception: catch, log, respond with a typed error.
- Code, identifiers and comments in **English**. Comments: rare and very terse — only invariants/constraints the code does not express; they describe how the code works NOW (never history like "it used to be X", never the obvious, never a note to the reviewer).
- UI: server state lives in the zustand store fed by the WS; components do not do their own fetch.

## Env, ports and paths (constants in `@augdeck/shared/constants.ts`)

| Name | Default | Use |
|---|---|---|
| `AUGDECK_PORT` | `7777` | daemon HTTP+WS+MCP |
| `AUGDECK_HOME` | `~/.augdeck` (`~/.cockpit`, used in place, when only it holds a `state.db` — C5) | state.db, sessions/<sid>/{output.log,snapshot.bin}, config.json |
| `AUGDECK_SESSION` | — | injected by the daemon into the PTY env; identifies the session in hooks and MCP |
| `AUGDECK_CMD` | `claude` | binary override for dev/test |
| Endpoints | — | `GET /healthz` · `GET /ws` · `POST /hooks/:event` · `ALL /mcp` |

Always bind to `127.0.0.1`. No auth in v1 (localhost only) — do not invent any. Origin and `Host` must be loopback on every route (C1 2.6.0).

## Tests

- Unit with vitest per package; `pnpm -w test` runs every package, never `e2e/`.
- **Contract tests**: golden fixtures in `packages/shared/fixtures/*.json` (valid and invalid C1/C2/C3 messages). Daemon and UI validate against the same fixtures.
- PTY integration uses `bash -lc` as the fake command (`AUGDECK_CMD`); nothing under `pnpm -w test` depends on `claude`.
- End to end (`e2e/`, local only) is the one place the real `claude` runs: tiers, tags and when to run them in [03-TESTING.md](03-TESTING.md).
- No screenshot tests in v1.
- **No clock assertions.** Measure and log the number; assert the invariant the test's name
  promises. A `ms` ceiling passes on this machine and breaks on the CI runner, which is where the
  release is cut — it has happened twice (`fs.watch` in parking, `ms/op` in F12, the latter
  taking down a release). A ceiling only with an order of magnitude of slack, and saying why.
  Under an AI agent vitest picks a minimal reporter that hides `console.log` from passing tests:
  run with `--reporter=default` to read the logged numbers.
- **Live verification is not Playwright's `evaluate`.** CDP ignores the CSP and runs outside the cage: it has
  already reported `eval` working inside a sandbox that forbids it. Make the page evaluate and read
  its result.
- The operator's daemon runs on 7777. A probe brings up **its own daemon**, isolated `AUGDECK_HOME` and
  a high port, taken down by the pid it created. Never `pkill` by name pattern.
- A test that unsets `AUGDECK_HOME` sets `HOME` to a throwaway directory first: without an explicit
  home, the C5 rule looks for the real `~/.augdeck` and `~/.cockpit`.

## Git

- Branch per feature: `fXX/short-name`. Commits in English, conventional commits (`feat:`, `fix:`, `test:`, `docs:`), subject ≤60 chars; body only when the diff does not speak for itself.
- A subagent does not merge; the orchestrator integrates.

## Definition of Done (every feature)

1. Builds (`pnpm -w build`) and tests green (`pnpm -w test`).
2. All of the feature's "Acceptance" items demonstrable by the commands in the report.
3. Zero files touched outside Ownership.
4. Edges validated with zod + errors logged, not thrown.
5. No silent TODO: pending items go in the final report.
