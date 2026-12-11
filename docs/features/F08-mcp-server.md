# F08 — `augdeck` MCP server (UI tools)

Phase: 1 · Depends on: F01 · Parallel with: F02, F03, F04, F06
Contracts: **C3 (full)**, C1 (ask/panel broadcasts) · Ownership: `packages/daemon/src/mcp/**`

## Goal

Streamable HTTP MCP server at `/mcp` with the C3 tools working (`ui_ask`, `ui_panel_upsert`, `ui_panel_remove`, `ui_status`; kind `html` returns "not yet enabled"). State in memory in this phase (F12 persists).

## Spec

- `@modelcontextprotocol/sdk` `McpServer` mounted on hono (`ALL /mcp`); **instructions** exactly as in C3; extract `x-augdeck-session` per request and inject it into the handlers' context; no header/invalid sid → `isError`.
- `ui_ask`: validates (zod C3), creates an Ask, `bus.publish("ask.created")`, registers a pending Promise resolvable by `ask.resolve` (handler registered on the bus). **Progress notification every 30s** while pending (use the SDK's progress mechanism). `timeout_s` → timer → status `timeout`. C3 JSON result. Multiple simultaneous asks from the same session: allowed, FIFO on the taskbar.
- `ui_panel_upsert`: validates the shape per kind (C3); upsert into `PanelStore` (Map by sid+panel_id); `panel.upsert` broadcast. `ui_panel_remove` likewise. `ui_status` → updates `session.goal` (route to the state manager if F07 is merged; otherwise internal kv + minimal session.upsert broadcast — leave a TODO wire for F07).
- Coherent tool annotations (mutating, not open-world); 1-line descriptions each, focused on the trigger.
- Server registration in the plugin belongs to F06 (`.mcp.json`) — here only the endpoint. Coordinate port/path via the shared constants.
- Debug: route `GET /mcp/debug/asks` (DEV only) listing pending ones.

## Acceptance

1. Claude session via augdeck: "use ui_ask and ask me A or B" → `ask.created` on the bus (see via wscat or F09's UI if ready); manual `ask.resolve` → tool result with the choice in <1s.
2. Ask unanswered for >2min → becomes a background task in claude (harness behavior) and still resolves correctly later.
3. "create a mermaid panel of flow X" → `panel.upsert` with valid content; upsert of the same panel_id updates without duplicating.
4. Invalid content (mermaid as an object, etc.) → `isError` with a validation message; the model manages to fix it and repeat.
5. Unit: each tool with valid/invalid C3 fixtures; progress notifications observable in a test (fake timer).
