# F38 — expanded panel: any context panel over the window

Phase: 6 · Effort: S · Depends on: F10 (panels), F17 (html frames), F31 (app runtime)
Contracts: C6 4.1.0 (`leader e`, Expanded panel) · **No protocol, daemon or storage change**
Ownership: `packages/ui/src/panels/{expand,usePanelActions}.ts`, `packages/ui/src/panels/PanelHost.tsx`,
`packages/ui/src/panels/panels.css`, `packages/ui/src/panels/kinds/{index.tsx,types.ts}`,
`packages/ui/src/panels/kinds/app/{runtime,bridge}.ts`, `packages/ui/src/panels/kinds/app/AppPanel.tsx`,
`packages/ui/src/shell/{Shell.tsx,shellStore.ts,shell.css}`, `packages/ui/src/keys/**`, `e2e/**`

## Goal

- A diagram, table or diff too large for the dock could only be read by widening the dock.
- Target: the dock's active panel covers the window on request and goes back unchanged; a live
  panel keeps its frame, its state and what the operator opened in it.

## Scope of the work

### 1. Store and host (`panels/expand.ts`, `PanelHost.tsx`)

- `usePanelExpand`: `active` (published by the context host), `expanded`, `open`, `close`, `toggle`.
  One panel at a time; viewer state only, outside the persisted `ui` flags.
- The context host itself becomes `position: fixed; inset: 0` (`panel-host-expanded`, z-index 100).
  Its children keep their slots: the tab row is replaced by a bar with the title and **Close**
  (`esc` shown), and the body element and its kind stay mounted.
- A kind learns it is expanded through one prop: `PanelKindProps.expanded`.
- Expansion ends when the panel is removed, another session becomes visible, or the dock is hidden.
- Focus moves to Close on open and back to where it was on close.

### 2. Ways in and out

| Gesture | Effect |
|---|---|
| Expand (⤢) in the dock's panel header | open |
| `leader e`, "Expand panel" in the palette | toggle; opens the context dock (leaving zen) first |
| `esc` from inside the panel, from the page body, or from an ancestor of the panel's host | close (window listener, bubble phase). Trap: Dockview's `.dv-content-container` is focusable (`tabIndex -1`) and takes the focus after a press on anything in the panel that cannot take it |
| `esc` inside an `app` frame | the runtime posts `augdeck:escape`; `AppPanel` replays a keydown from the frame element, which bubbles to the window |
| `esc` inside an `html` frame | stays in the frame (no runtime there) |
| Close | close |

- An open leader consumes its own `esc` first; a palette or dialog over the panel keeps its own.
- Shell overlays sit above the expanded panel: leader 120, palette and dialogs 130, context menu 140.

## Out of scope

Zoom, pan, wheel zoom or drag inside the expanded panel (P03, undecided); expanding the fleet or the
terminal; more than one expanded panel; remembering the expansion across reloads.

## Acceptance

| # | Criterion | Proven by |
|---|---|---|
| 1 | Expand, `leader e` and the palette open the active panel over the window under a bar with its title and Close | `expand.test.tsx`; e2e `@expand` |
| 2 | `esc`, Close and `leader e` go back | `expand.test.tsx`; e2e `@expand` |
| 3 | Expanding and closing never remount the terminal (same node, same xterm element) and never reload an app frame (same iframe node, same `contentWindow`, a value set on it survives) | `expand.test.tsx` (keying the body on the expansion makes it fail: checked by hand); e2e `@expand` (frame mark, terminal mark, view-local state kept) |
| 4 | An `esc` the app view leaves alone reaches the host and closes; one the view handles does not | `app.test.tsx`, `expand.test.tsx`; e2e `@expand` |
| 5 | An open leader and a palette over the panel keep their own `esc` | `expand.test.tsx` |
| 6 | Ends when another session becomes active, when the panel is removed and when the dock is hidden | `expand.test.tsx` |
| 7 | Nothing of the expansion reaches the saved layout | `expand.test.tsx` |
| 8 | The panel covers the window: its box equals the viewport and it is what sits at the window's centre | e2e `@expand` |
| 9 | Any kind: a typed panel and a live panel expand and come back | e2e `@expand`, `@diff` |
| 10 | A diff lays itself out in columns when expanded on a window ≥900 px | F37 acceptance 17 |
| 11 | `esc` inside an `html` frame does not close: the cage injects no script | by construction; no test |
| 12 | Human check: the bar and the expanded panel read well on a narrow window | not automated |

## Recorded traps

- **Moving an iframe reloads it**: a portal or any re-parenting gives the frame a new window, in a
  browser and in jsdom alike. The host stays where it is and only its CSS changes.
- **`position: fixed` and ancestors**: a `transform`, `filter`, `contain` or `will-change` on any
  ancestor would trap the host inside the dock. dockview 3.2.0 sets none; the e2e box and
  `elementFromPoint` checks catch an upgrade that adds one. dockview sashes sit at z-index 99.
- **`height: 100%` plus padding**: the dock's host keeps `height: 100%`; fixed, it ran 12 px below
  the window until the expanded rule set `height: auto`. The e2e box check caught it; jsdom has no
  layout.
- **A sandboxed frame keeps its keys**: an `esc` typed inside never reaches the parent document.
- **dockview's active group follows focus**: focusing Close makes the context group active in the
  saved layout, as a click in the dock does; the expansion itself is never saved.
