# F44 — Window chrome: one bar on top, one at the bottom

Phase: 7 (product polish) · Effort: M · Depends on: F42 (tokens), the decision taskbar's removal (C6 5.0.0)
Contracts: C6 5.1.0 (rails, dock headers, status bar, empty window, title bar) · F34 amended (window title bar)
Ownership, in two parts that share no file (`terminal/terminal.css` goes with the shell):

| Part | Files |
|---|---|
| shell | `packages/ui/src/shell/**`, `packages/ui/src/App.tsx`, `packages/ui/src/terminal/terminal.css`, `packages/ui/src/theme/base.css` (dockview variables), `packages/ui/test/shell/**`, `packages/desktop/src/{main,policy}.ts`, `packages/desktop/test/**`, `e2e/**` |
| docks | `packages/ui/src/fleet/**`, `packages/ui/src/panels/{PanelHost.tsx,panels.css}`, `packages/ui/test/{fleet,panels}/**` |

## Goal

- Today, above the terminal: the window's title bar, the tab strip and a dock header that reads
  "Terminal", about 93 px. Each dock's name is written twice, on its rail and on its header. The
  rails are rotated text, the right one upside down. The status line floats over the bottom right
  corner of whatever is there. An empty window says "no session" and nothing else.
- Target: one bar on top (tabs, and on macOS the window's own controls), one line at the bottom
  (status), nothing in between that is not a dock or the terminal.

## Shell

| Piece | Change |
|---|---|
| Tab strip | 40 px. The active tab is raised (`--bg-surface`) with an accent edge on top; the others are text on the chrome. The index `1..9` reads as a key hint after the name. Close shows on hover and on focus. New session is an icon button; at the right end a palette button with its key. |
| Title bar, macOS app | The window is opened with `titleBarStyle: 'hiddenInset'` and the page with `?chrome=inset`. The page sets `data-chrome="inset"` on `<html>`: the strip leaves 78 px for the window controls, drags the window, and its buttons and tabs do not. Other platforms and the browser keep what they have. |
| Zen | The strip is hidden as today. With `data-chrome="inset"` a bare 28 px bar stays, to drag the window and to keep the terminal out from under the window controls. |
| Rails | 28 px. An icon per dock (fleet: rows; context: a side panel), the badge under it and upright on both sides, the dock's name as tooltip and accessible name. `data-testid`, `aria-expanded` and the click stay. |
| Dock headers | Dockview's tab row is hidden for the three groups, without removing or recreating a group: the terminal is never remounted (C6). |
| Status bar | A 28 px line under the workspace, in the shell's grid: connection, session count, daemon version, last error, pending feedback reports (the button from F35), and the leader key as a hint. It replaces `status-pill`; `data-testid="status"` and its text stay. Hidden in zen. |
| Empty window | With no session, over the terminal's place: the mark, "No sessions yet", one sentence, **New session** with its key, and three hints (the leader key, the palette, the fleet). The `TerminalHost` stays mounted underneath. |
| Icons | `shell/icons.tsx`: inline SVG, `currentColor`, 16 px. No icon library. |
| Terminal's frame | The terminal fills its pane edge to edge on `--bg-terminal`: no band of another colour around it. Its inner padding is 8 px and belongs to the terminal's own surface. |
| Palette rows | A session's name keeps its width; the folder beside it is what gives way, cut from the left so its tail stays. Today the name is cut to three letters and the path takes the row. |

- Keys shown in the interface come from the resolved keybindings, never a literal.
- The palette button and the empty window's button call the actions the leader already calls.

## Docks

| Piece | Change |
|---|---|
| Fleet header | 34 px: "Fleet" and the counters on one line; the scope line (C6 2.2.0) under it when scoped. Text and `data-testid`s unchanged. |
| Fleet rows | Name at 13 px medium; the state at 12 px on the right, in `--attention` for `needs_you`; a `needs_you` row on `--attention-soft`, the active row on `--accent-soft`; the goal at 12 px muted; the activity line at 11 px in `--font-mono`. Group headings at 11 px, upper case, `--text-subtle`, with their count. Glyphs as C4 says. |
| Fleet row actions | Park, resume and keep-hot take no height while hidden: today their empty strip leaves a gap under every row. They show on hover and on focus, over the row's right end, and stay reachable by keyboard. |
| Context dock header | The panel tab row is the dock's header: 34 px, the active tab underlined in `--accent`, age, zoom and Expand on the right as today. With no panel: "Context" and "no panels". |

## C6 5.1.0 (the orchestrator writes it; the text)

- Layout: a rail shows the dock's icon and an optional badge; its name is its tooltip and accessible
  name.
- Layout: a dock draws its own header. Dockview's tab row is not shown; the terminal has no header.
- **Status bar**: one line at the bottom of the window, present except in zen: connection, session
  count, daemon version, the last error, pending feedback reports (2.4.0) and the leader key. It
  takes its own height and covers nothing.
- **Empty window**: with no session the terminal's place shows how to open one: the action and its
  key, the leader key, the palette.
- In the desktop app on macOS the tab strip is the window's title bar: it drags the window, its
  controls do not. In zen a bare bar of the title bar's height stays.

## Acceptance

1. Shell unit tests: the status bar renders the same text the pill did, with the feedback button;
   the empty window shows with zero sessions and leaves when the first arrives, the `TerminalHost`
   node being the same before and after; a rail keeps `aria-expanded`, its badge and its toggle;
   `data-chrome` follows the query string.
2. Desktop unit test (`policy.ts`): the window options and the page URL per platform.
3. Fleet and panel tests still pass with their text and `data-testid`s unchanged.
4. `pnpm -w build && pnpm -w typecheck && pnpm -w test` exit 0.
5. `pnpm e2e --tags "@smoke or @sessions or @layout or @groups or @fleet or @expand"` passes, and
   `pnpm e2e:desktop`.
6. Measured in the report, on a 1440 × 900 window with both docks open: the terminal's rows and
   columns before and after.
7. Human check: drag the window by the strip and by the zen bar on macOS; the window controls do
   not overlap a tab; full screen and back; a narrow context dock (212 px) still reaches zoom and
   Expand.

## Traps

- Hiding a Dockview header by removing the group, or by a prop that rebuilds the grid, remounts the
  terminal. Check the node's identity, not its look.
- A draggable region swallows clicks: every control inside it opts out.
- In full screen macOS hides the window controls and the 78 px stay empty; the page has no Electron
  API to know (F34: no preload).
- The e2e steps read the status text and the rails by `data-testid`: keep both.
- The band around the terminal was xterm's own `.xterm-viewport`: black in xterm's stylesheet,
  spanning the `.xterm` padding and the remainder under the last row. `terminal.css` paints it
  `--bg-terminal`; `base.css` and the pane padding were not the cause.
- xterm gives its root element the class `terminal` too: a `.terminal` rule styles both.
- `group.header.hidden = true` on each live group (`api.groups`) hides Dockview's tab row; a later
  `setVisible(true)` keeps it hidden. Nothing is removed or re-added.
- A drag region does not hand clicks to the page, right clicks included: under the inset chrome the
  strip's own menu opens only from `+`; every item is also a palette action (C6).
- A button in the empty window named "new session" would make the e2e `new session` locator match
  twice: its accessible name carries its key.
- `.pane` (`shell.css`) pads 8 px. The docks zero it in their own stylesheets with `.pane.pane-sidebar` and
  `.pane.pane-context`, so their headers run edge to edge; renaming those classes brings the inset back
  without an error.
- `fleet.css` also styles the tab strip's badge (`tab-badge.tsx` imports it). The fleet places the
  badge's parts with `order` under `.fleet-head`; the shared `.tab-state` and `.tab-bg` rules stay as the
  strip needs them.
- Fleet row actions hide by `opacity`, never `visibility` or `display`: Playwright clicks an `opacity: 0`
  button (it counts as visible) and the keyboard reaches it; either of the other two takes both away.
- They show on `:has(:focus-visible)`, not `:focus-within`: a mouse click leaves focus on the row, and
  `:focus-within` kept them over the active row's state for good.
- jsdom lays nothing out: "no height while hidden" is read on a screenshot (an item's height equals its
  row's); the unit test pins the CSS rules it follows from.
- CSS `zoom` on `.panel-body` scales its own margin: the margin is divided by `--panel-zoom`.
- The panel tablist hides its scrollbar (a 34 px header has no room for one): a plain wheel scrolls it
  sideways, its last 16 px fade to say there is more, and the active tab never shrinks. Under 300 px the
  age gives way (container query) so zoom and Expand stay in view.
