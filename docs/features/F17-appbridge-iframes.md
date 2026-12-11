# F17 — HTML panels in a sandboxed iframe (the MCP Apps path)

Phase: 4 · Depends on: F10 · Parallel with: F13, F16, F18
Contracts: C3 (kind `html`), C1 (panel.*) · Ownership: `packages/ui/src/panels/kinds/html/**`, `packages/daemon/src/mcp/html-gate.ts`
Allowed dependency exception: `@modelcontextprotocol/ext-apps` (evaluate; see spec).

## Goal

Enable the `html` kind: arbitrary content authored by the model running in the same cage as the MCP Apps standard — no network, no access to the host. The basis for, later, hosting full MCP Apps from third-party servers.

## Spec

- **Enable on the server** (`html-gate.ts`): remove the `isError "not yet enabled"` of the `html` kind (F08) behind config `panels.html: true` (default true from this feature on); validation: string ≤ 512KB.
- **Render** (`kinds/html/`): iframe with `sandbox="allow-scripts"` (NEVER `allow-same-origin`), content via `srcdoc` with a wrapper that injects `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;">` before the model's HTML.
- **postMessage bridge v1 (minimal)**: origin verified; messages accepted from the iframe: `{type:"augdeck:resize", height}` (auto-height, clamp 80–1200px) and `{type:"augdeck:action", action, payload}` → `panel.action` on the bus (C1 ADDITION: `panel.action {panelId, sid, action, payload}` server→client→log; consumption by the model stays post-v1 — the orchestrator bumps C1 together with F16 to 1.1.0). Host→iframe: `{type:"augdeck:init", props}` on load.
- **Evaluate `@modelcontextprotocol/ext-apps` (AppBridge)**: if the host module fits directly (iframe + ready-made JSON-RPC), use it and align the messages above to the official `ui/` dialect; if it requires a full MCP host, keep our own wrapper and record an analysis (1 page in the report) of the migration path. The decision is documented in `docs/notes/appbridge.md` (create it).
- Lifecycle: the iframe unmounts when the panel is hidden (inherits from F10); reload from the content on re-show (the widget's internal state is disposable in v1 — document it in the skill? NO — F15 owns the skill; just report it).

## Acceptance

1. Claude creates an html panel with buttons/inline JS → renders and works in isolation.
2. External `fetch()`, `window.top`, cookies → all blocked (demonstrate in the console and report).
3. `augdeck:resize` adjusts the height smoothly with clamp; `augdeck:action` shows up in the daemon log.
4. 1MB HTML → size `isError`; malformed HTML renders what it can without breaking the app.
5. 5 hidden html panels → no iframe in the DOM.
