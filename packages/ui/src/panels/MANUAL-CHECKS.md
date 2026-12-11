# Panels — manual checks (F10 acceptance 1)

Acceptance 1 needs a real `claude` driving the MCP tools plus a real browser, so it is not
automated. Acceptance 2, 3, 4 and 5 are covered by `packages/ui/test/panels/`.

## Setup

```sh
export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/v22.17.1/bin:$PATH"
./scripts/dev.sh          # augdeckd on 7777 + vite on 127.0.0.1:5173
```

Open <http://127.0.0.1:5173>, `ctrl+space t` to create a session on any repo, and wait for the
claude TUI. Keep the right dock (`context`) visible — that is where `placement_hint` defaults.

## 1 — Live tasklist, three updates

Prompt claude with something like:

> Use the augdeck panel tool to open a tasklist panel with panel_id "tasks" and three steps,
> then update the same panel three times: first step doing, then done, then all done.

Watch the `context` dock while it runs:

- The first `ui_panel_upsert` opens exactly one tab titled with the panel title plus a `0/3`
  progress badge.
- Each update repaints within one frame of the WS message (devtools → Network → WS shows the
  `panel.upsert` frame; the glyph and the badge change on the same tick). No white flash, no
  scroll jump, no reflow of the tab strip.
- The tab count stays at 1 through all three updates — a duplicate would mean the panel key
  changed.
- The relative time in the strip right corner resets to `just now` on each update.
- `×` on the tab removes it and the panel does not come back (devtools shows `panel.close`
  out, `panel.removed` in).

Then ask for a mermaid panel and a markdown summary in the same session:

- Both open as extra tabs; switching tabs swaps the body and keeps the other panels alive in
  the store (switch back, the content is still there).
- Open a second session (`ctrl+space t`), switch tabs: its panel set is empty and the first
  session's panels are gone from the DOM (Elements pane, search for the panel title).

## Known gaps to confirm at the gate

- The pin glyph is read-only: C1 1.2.0 has no client→server message to toggle `pin`, so a
  pinned panel can only be produced by `ui_panel_upsert { pin: true }`.
- Panel filtering follows `focusedSid` from the C1 store and falls back to the shell's active
  tab, because the shell sends `session.focus` straight through the socket instead of
  `actions.focusSession`. If that wiring changes, drop the fallback in `PanelHost.tsx`.
