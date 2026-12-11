# F18 — Named layouts + ui_layout_suggest

> **Removed in the pre-publication cut** (C1 3.0.0, C3 4.0.0, C5 3.0.0, C6 3.0.0): named layouts, `leader+l`, `layout.apply`, `ui_layout_suggest` and `layoutSuggest` are gone; the `workspace` layout stays.

Phase: 4 · Depends on: F04, F08 · Parallel with: F13, F16, F17
Contracts: C6 (formats/built-ins), C3 (ui_layout_suggest), C1 (layout.save) · Ownership: `packages/ui/src/layouts/**`, `packages/daemon/src/mcp/layout-tool.ts`

## Goal

Layouts as citizens: built-ins (`default`, `review`, `fleet`, `zen`), custom ones saved by the user, and Claude able to *suggest* a switch — with consent through the taskbar.

## Spec

- `layouts/registry.ts`: C6 built-ins as versioned JSON in the code; custom via C5 (`layouts` table, `layout.save {id: <name>}`); picker in the palette + `leader+l`.
- Applying a layout: Dockview `fromJSON` + group flags (C6) **without unmounting the active TerminalHost** (C6 rule: move, do not recreate; re-fit at the end). Transition <150ms with no flash.
- "Save current layout as…" (palette): captures serialized + flags → `layout.save`.
- **`ui_layout_suggest`** (daemon, `layout-tool.ts`): enable the C3 tool; config `layoutSuggest: "auto"|"ask"|"off"` (default `ask`); `ask` → creates a synthetic Ask on the taskbar ("Claude suggests layout review [apply][ignore]") reusing the whole F09 flow; `auto` → applies and returns `{applied:true}`; `off` → `{applied:false, reason:"disabled"}`. The tool's result reflects the user's decision when `ask`.
- Layout applied by suggestion → discreet toast with "undo" (goes back to the previous snapshot; keep 1 level of undo in memory).

## Acceptance

1. Switch between the 4 built-ins: the terminal never blinks/loses state; toggles reflect it.
2. Save a custom one, reload the page, apply → identical.
3. `ui_layout_suggest` with `ask`: the chip appears; applying changes the layout and the tool receives `{applied:true}`; ignore → `{applied:false}`.
4. `auto` and `off` behave according to config; undo restores the previous one.
5. Unit: registry (merging built-ins+custom, name precedence) and undo.
