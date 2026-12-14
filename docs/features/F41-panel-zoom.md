# F41 — zoom for every panel

Phase: 6 · Effort: S · Depends on: F10 (panels), F38 (expanded panel)
Contracts: C6 4.3.0 (panel zoom) · **No protocol or storage change**: viewer state only
Ownership: `packages/ui/src/panels/{PanelHost.tsx,zoom.ts,panels.css}`,
`packages/ui/src/panels/kinds/TablePanel.tsx` (viewport height), `packages/ui/src/panels/kinds/diff/diff.css`
(one rule), `e2e/**`

## Goal

- Panel text has one size; a dense table, diff or live panel could not be read larger, nor seen whole
  smaller, without zooming the whole window.
- Target: `−`, the percentage and `+` per panel, scaling what it shows and nothing else.

## Scope of the work

- `zoom.ts`: `ZOOM_STEPS` (50…300, C6), `stepZoom(level, ±1)`, `usePanelZoom` (zustand, a level per
  panel key; `step`, `reset`). A key with no entry is at 100%. Not in the saved layout: a reload
  starts at 100%.
- `PanelHost`: `PanelZoom` beside Expand in the tab row and beside Close in the expanded bar, for
  every kind but `mermaid` (F40 has its own) and `canvas` (F46 has its own). The percentage is a button back to 100%; `−`/`+` are
  disabled at the ends.
- The body (`panel-body`, the same node in the dock and expanded) carries CSS `zoom` and
  `--panel-zoom`. No transform, no wrapper, no remount: layout reflows, text and frames stay sharp.

| Kind | What CSS `zoom` does (Chromium 160, measured) |
|---|---|
| typed kinds | text and boxes scale; the body reflows at its width ÷ zoom and scrolls |
| `table` | rows scale; the virtual window follows the body's height in its own pixels (ResizeObserver) |
| `diff` | scales; columns still from a 900 px window when expanded; the review bar stays at the bottom, its padding over the status pill kept in window pixels |
| `html`, `app` | the frame's content scales (`devicePixelRatio` = zoom, `innerWidth` ÷ zoom); its reported height still fits; the frame is not reloaded |

## Out of scope

Keys (`cmd`/`ctrl` with `+`/`−` stay the window's zoom); persisted zoom; zoom for `mermaid`; pinch or
wheel zoom on a panel.

## Acceptance

| # | Criterion | Proven by |
|---|---|---|
| 1 | The control is in the header of every kind but `mermaid` and `canvas`, in the dock and expanded | `panel-zoom.test.tsx` |
| 2 | Steps are C6's; `−`/`+` step one, disabled at 50% and 300%; the percentage goes back to 100% | `panel-zoom.test.tsx` |
| 3 | A level per panel, kept across tab switches and Expand | `panel-zoom.test.tsx` |
| 4 | The body is scaled, the header is not; text is drawn at the level | `panel-zoom.test.tsx`; e2e `@panels` |
| 5 | Zoom rebuilds nothing: the same body, app frame and frame window | `panel-zoom.test.tsx`; e2e `@panels` |
| 6 | A long table draws rows to the bottom after zooming out | `panel-zoom.test.tsx` |
| 7 | The diff review bar stays at the bottom and clear of the status pill at every level | human check: a reviewed diff at 50% in the dock |
| 8 | A frame's content scales in the desktop app as in Chromium | human check: an `app` panel at 200% in the app |

## Recorded traps

- **Playwright ignores the zoom inside a frame**: `boundingBox` of an element in a zoomed frame is
  in the frame's own pixels, and `click()` on it lands at the unzoomed point (on the terminal, in a
  probe at 150%). Window size = own size × the frame element's drawn width ÷ its `offsetWidth`; a
  real mouse at that point hits the element. Scenarios click in a frame before zooming it.
- **Fixed-pixel clearances scale too**: the diff review bar's padding over the status pill shrank
  under it at 50%; it is `calc(28px / var(--panel-zoom, 1))`.
- **A height read once goes stale**: the table read its viewport at mount and left the bottom blank
  at 67% and 50%.
- **jsdom lays nothing out**: unit tests read `style.zoom` and stub `clientHeight` and
  `ResizeObserver`; the real layout is the e2e scenario's.
