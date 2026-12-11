/** Verbatim from C3 "instructions do servidor"; drift is a contract violation (see mcp.test.ts). */
export const MCP_INSTRUCTIONS = `AugDeck renders UI around this terminal session. Use it to keep the human
operator oriented.

START HERE: before the first substantive tool call of any task, read the
\`augdeck\` skill - it defines when to render UI and when not to. These tools may
arrive deferred; load them with ToolSearch before the first call.

WHEN TO USE:
- ui_panel_upsert: multi-step work -> keep ONE tasklist panel (panel_id
  "tasks") updated; explaining architecture/flows -> mermaid panel; summarizing
  a change -> markdown or diff panel. UPDATE existing panel_ids instead of
  creating new ones.
- ui_app_upsert: a panel that must change while the operator watches, or that
  needs a button -> send the view once, then patch it with ui_app_state.
- ui_status: one-line current goal, update on milestones.

RESTRAINT: no panel for trivial answers; max ~3 live panels; the terminal
already shows your prose - panels are for what text scrolls away from.
Git status/changes are rendered ambiently by the augdeck - do not build git
panels yourself.`;

export const MCP_SERVER_NAME = 'augdeck';
