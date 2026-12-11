# F06 — Claude Code plugin (hooks + .mcp.json) and ingest in the daemon

Phase: 1 · Depends on: F01 · Parallel with: F02, F03, F04, F08
Contracts: **C2 (full)**, C3 (only the `.mcp.json`) · Ownership: `plugin/**`, `packages/daemon/src/hooks/**`

## Goal

An installable plugin that instruments any `claude` session spawned by augdeck: all C2 hooks reaching the daemon + the MCP server declared. The state machine is NOT here (F07); here it is wiring, queue and raw activity broadcast.

## Spec

- **Mandatory step 0**: validate the exact plugin structure against the official docs (code.claude.com/docs/en/plugins) — manifest names (`plugin.json`/`.claude-plugin/`), `hooks/hooks.json` format, path var `${CLAUDE_PLUGIN_ROOT}`, plugin `.mcp.json` syntax with `${VAR}` expansion in headers. Adjust whatever diverges and RECORD it in the report.
- `plugin/`: manifest (name `augdeck`, version 0.1.0), `hooks/shim.sh` (exactly C2), `hooks/hooks.json` covering ALL events in the C2 table with a 5s timeout, `.mcp.json` (server `augdeck`, HTTP `http://127.0.0.1:${AUGDECK_PORT:-7777}/mcp`, header `x-augdeck-session: ${AUGDECK_SESSION}`), placeholder `skills/augdeck/SKILL.md` (F15 writes the real one), `README.md` (installation: `--plugin-dir` for dev).
  - If `${AUGDECK_SESSION}` expansion in headers does not work in the current version: implement the fallback `plugin/hooks/mcp-shim.mjs` (stdio→HTTP, reads env, forwards JSON-RPC) and use it in `.mcp.json`; document the choice.
- **Daemon** (`hooks/ingest.ts`): route `POST /hooks/:event` → immediate 200 `{}` + in-memory queue (order per sid); the consumer validates the fields it uses (loose zod), correlates by the `x-augdeck-session` header, binds `claude_session_id` on `SessionStart` (source startup/resume/clear) and publishes on the bus: `activity` (C1) for tool/notification/subagent/task/compact + a typed internal event `hookEvent(sid, parsed)` that F07 will consume (internal `bus.handle` / EventEmitter — expose and document it).
- Smoke script `scripts/smoke-hooks.sh`: brings up the daemon, runs `claude --plugin-dir plugin -p "diga oi"` with `AUGDECK_SESSION=test` and prints the events received.

## Acceptance

1. Session spawned with the plugin: the daemon logs `SessionStart` (with session_id), `UserPromptSubmit`, `PostToolUse` (if there is a tool), `Stop`, `SessionEnd` — hook→log latency <200ms.
2. `/mcp` in the session lists the `augdeck` server as connected (is F01's 501 endpoint enough for the handshake to fail "gracefully"? — if the SDK requires it, bring up a minimal echo server on `/mcp` behind a DEV flag; document it).
3. Daemon off: the claude session works 100% normally (silent shim).
4. Unknown event payload → accepted and logged, no crash (test with curl).
5. C2 fixtures (shared) validate in the ingest.
