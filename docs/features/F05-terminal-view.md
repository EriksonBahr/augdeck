# F05 — TerminalHost (xterm.js with attach/replay and rendering only what is visible)

Phase: 1b (integrates F02+F03+F04) · Depends on: F02, F03, F04 · Parallel with: —
Contracts: C1 (attach/pty.*), C6 (leader+s search) · Ownership: `packages/ui/src/terminal/**`

## Goal

A real terminal in the central panel: the active tab mounts a live xterm.js; hidden tabs have no renderer at all (the daemon is the memory).

## Spec

- `TerminalHost`: mounts `@xterm/xterm` for the focused session with addons `fit`, `webgl` (try/catch → DOM/canvas fallback with a log), `web-links`, `search`.
- Attach flow (C1): `attach {sid, cols, rows}` → write the decoded `snapshotB64` → apply subsequent binary frames in order. `pty.gap` → clear the viewport + apply `pty.snapshot`.
- Tab switch: `detach` the previous one, **full dispose** (WebGL renderer included — context leak is the classic bug), attach the new one. Switching back must restore an identical screen (via the daemon's snapshot).
- Input: `onData` → `pty.input` base64; xterm's default bracketed paste; `onResize` (fit + the container's ResizeObserver) → `pty.resize` **only if the tab is focused** (follow-focused, C1).
- Search: `leader+s` opens a find bar (addon-search) with next/prev/esc.
- Theme: dark default consistent with the app; mono font configurable via a CSS var (do not invent a settings system).
- Register the action in F04's key registry; no protocol logic outside F03's ws-client/store.

## Acceptance

1. With real `claude`: the TUI renders correctly (256 colors, cursor, spinner), typing is fluid, TAB/arrows/ctrl+r work (leader intercepted only on `ctrl+space`).
2. Switch tab and come back: identical screen (the replay covers up to `HEADLESS_SCROLLBACK` lines — 2.000; the full history lives in the daemon's `output.log` and is not served in v1), no empty flash >100ms.
3. Window resize → claude's TUI reflows; a second view (another browser tab) on the same session sees the same content; resize follows the focused one.
4. 10 tabs created: only 1 xterm mounted (verifiable via the DOM), page memory stable when cycling through all of them.
5. Kill the daemon midway: "disconnected" overlay on the terminal; reconnects and re-attaches on its own.
