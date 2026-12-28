/** Verbatim from C3 "Server instructions"; drift is a contract violation (see mcp.test.ts). */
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
- ui_canvas_open: a screen, flow or layout to look at before building it ->
  write it as HTML boards, one file or a folder of pages (the \`augdeck-canvas\`
  skill has the format), open it once, then just edit - the canvas follows.
- ui_status: one-line current goal, update on milestones.
- ui_glossary: your answer numbers or names things and then cites them by that
  label ("item 2", "option B", "phase 1", "the first level"), or cites a task
  or ticket id -> right before writing it, declare what each label stands
  for; the operator hovers the label wherever it comes up again.

RESTRAINT: no panel for trivial answers; max ~3 live panels; the terminal
already shows your prose - panels are for what text scrolls away from.
The operator opens the working tree's diff themselves - send a diff panel
only for a change that is not the working tree (a pull request, a commit
range) or when asked.
REVIEWING a change: one diff panel per change, your findings as \`comments\`
on its lines, the same panel_id updated as you go. The operator adds their
own and sends them all back to you here in one message.`;

export const MCP_SERVER_NAME = 'augdeck';
