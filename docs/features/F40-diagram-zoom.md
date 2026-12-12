# F40 — diagram zoom and pan in a `mermaid` panel

Phase: 6 · Effort: S · Depends on: F10 (panels), F38 (expanded panel)
Contracts: C6 4.2.0 (diagram zoom) · **No protocol or storage change**: viewer state only
Ownership: `packages/ui/src/panels/kinds/{DiagramZoom,MermaidPanel}.tsx`,
`packages/ui/src/panels/kinds/stack/StackPanel.tsx` (one line), `packages/ui/src/panels/panels.css`, `e2e/**`

## Goal

- A diagram wider than the dock was shrunk to its width: its text became unreadable, and Expand
  (F38) only helped up to the window's width.
- Target: zoom and pan inside the panel, the drawing kept sharp, the page's own scrolling untouched.

## Scope of the work

- `DiagramZoom({svg, expanded})` (one component, its only caller `MermaidPanel`): a toolbar and a
  scrolling viewport around the rendered SVG.
- The SVG itself is resized (`width`/`height` in px from its viewBox × scale, `max-width: none`):
  no CSS transform, no bitmap.
- Fit = the natural size, shrunk to the viewport width; range 10%–400%.

| Input | Effect |
|---|---|
| `−` / `+` | ÷/× 1.25 about the viewport's middle |
| **Fit**, double click | back to fit, scrolled to the top left |
| `ctrl`/`cmd` + wheel, trackpad pinch | zoom at the pointer, `exp(−deltaY × 0.01)` per event |
| two-finger touch pinch | zoom about the fingers' middle |
| drag on the drawing | pan; a press on the viewport itself (its scrollbar) is left alone |
| plain wheel | not taken: the viewport or the page scrolls |

- Fitted, it follows width changes (ResizeObserver) and Expand; zoomed, it keeps its scale. A new
  source goes back to fit. State is the component's: switching panel tabs resets it.
- A `stack` panel's diagram has no zoom (`MermaidView` without `zoom`).

## Out of scope

Zoom for `html`, `app` or `stack` panels; keyboard zoom; minimap; persisted zoom.

## Acceptance

| # | Criterion | Proven by |
|---|---|---|
| 1 | Opens fitted, never above natural size; the SVG is resized, not transformed | `zoom.test.tsx`; e2e `@panels` |
| 2 | Buttons step about the middle; Fit and double click go back | `zoom.test.tsx`; e2e `@panels` |
| 3 | `ctrl`/`cmd` + wheel zooms at the pointer; a plain wheel is not taken | `zoom.test.tsx`; e2e `@panels` |
| 4 | Several wheel events before a render add up | `zoom.test.tsx` |
| 5 | Two-finger pinch zooms about its middle; one finger pans again after | `zoom.test.tsx` |
| 6 | 10%–400%, the buttons disabled at the ends | `zoom.test.tsx` |
| 7 | Drag pans; a press on the scrollbar does not | `zoom.test.tsx`; e2e `@panels` |
| 8 | Fitted follows a resize and Expand; zoomed keeps its scale; a new source refits | `zoom.test.tsx` |
| 9 | A `stack` diagram has no zoom | `zoom.test.tsx` |
| 10 | Text stays sharp at 400% | human check: zoom a dense diagram in the app |

## Recorded traps

- **React's wheel listener is passive**: `preventDefault` on ctrl+wheel needs a native
  `{passive: false}` listener, or Chromium zooms the whole page.
- **Many wheel events per frame** (a trackpad pinch): each must start from the previous one's scale
  and scroll, not the last render's, or steps are lost.
- **mermaid sizes the SVG with `width="100%"` and a `max-width`**: the viewBox is the natural size.
- **A width of 0** is a viewport not laid out yet; it is read as fit = 100%, not as a tiny panel.
- **jsdom lays nothing out**: unit tests stub `clientWidth`, `clientHeight` and `ResizeObserver`;
  the e2e scenario proves the real layout.
