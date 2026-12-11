# P03 — Zoom and pan in the contextual panel

Status: proposal (author: feedback triage 2026-W32; decision/numbering/contracts: orchestrator)
Affects: C6 (→1.5.0), F10 (`packages/ui/src/panels/**`) · No C1/C3/C5 delta · Effort: S

## Motivation

Cluster `e3c31ccb1d852b28` (supersedes `53d6cd6b8af01f1b`) — 2 occurrences, 1 machine
(`desktop`, win32), one work repository, week 2026-W32. Both filed by the model itself
via `ui_feedback`.

A mermaid `gitGraph` with two lanes, cherry-picks and tags fits in the panel and is **illegible** at the
rendered size: commit ids and tags cannot be read. Without zoom, the operator goes back to the
terminal's prose — exactly the scrollback the panel exists to replace. The report gets
the point right: a table degrades by wrapping lines, a diagram only shrinks until it disappears. `mermaid` and `diff` are
the kinds that suffer.

It is the same axis as the week's other cluster (`025c2922deb16db6`): a panel that is present but not trustworthy
to look at. There because it was stale; here because it cannot be read.

## Scope

Zoom and pan of the **active panel's body**, never of the window. Enlarging augdeck's chrome along with it
would push the fleet, taskbar and the other tabs off the screen to read one artifact — the opposite of
decision 6 (cross-session surfaces are the product).

### Gesture and keyboard (the collision with the browser is the only real decision here)

- **`ctrl` + wheel = zoom of the panel under the cursor.** It is cancelable: `wheel` with `passive: false` and
  `preventDefault()` when `ctrlKey` and the target is inside `.panel-body`. Outside the panel
  body the event goes on to the browser.
- **The keyboard goes behind the leader**, not on `ctrl`+`+`/`-`/`0`. The original request was the browser's
  shortcut; in Chrome keyboard zoom is not cancelable on `keydown`, and C6 already forbids depending
  on a shortcut the browser owns ("never depend on `cmd+1..9`/`cmd+w`"). Therefore:
  `leader` `+` (in), `leader` `-` (out), `leader` `0` (reset). The browser's zoom stays
  the browser's, and the two things do not get mixed up.
- Range `[0.5, 4]`, step `0.1`. `leader` `0` goes back to `1.0` — not "fit": fitting requires measuring the
  content's bbox and the 100% value already solves the real case (enlarge and go back).

### Pan

Once the content overflows: **dragging moves the visible area**, with `cursor: grab` when
there is overflow and `grabbing` during the drag — the affordance shows up on its own, with no tooltip.
Scrollbars on the body stay present: they are the signal that there is more content, dragging is how
you get there. Complementary, not alternatives.

### State

Zoom and scroll position per `(sid, panelId)`, alive while the UI is open. Switching panel tab
or session and coming back preserves the view.

**It does not go into `layout.save`** (C1/C6) nor into the DB: it is an ephemeral view of an artifact, not workspace
layout. A UI reload goes back to 100%, and that is acceptable — the cost of restoring is one gesture.

### Out of scope

- Kind `html`: the iframe is a trust boundary (decision 8) and owns its own viewport;
  applying a `transform` from outside would scale the box, not the content. Gesture ignored, no error.
- Zoom per dock or global to the workspace — the request is per artifact.

## Acceptance

1. A `mermaid` panel with a dense `gitGraph`: `ctrl`+wheel enlarges **only** the panel body; tabs,
   terminal, fleet and taskbar do not change size.
2. Enlarged beyond the viewport: scrollbars appear on the body and dragging moves the view; the cursor is
   `grab` at rest and `grabbing` during the drag.
3. `leader` `+`/`-` step by 0.1 within `[0.5, 4]` and saturate at the ends; `leader` `0` goes back to
   100%.
4. Switching panel tab and coming back, and switching session and coming back: zoom and scroll preserved per
   `(sid, panelId)`.
5. Kind `html` panel: `ctrl`+wheel changes nothing and produces no error.
6. Reloading the UI: the panel goes back to 100% and no zoom shows up in `layout.save`.
7. Unit: range clamp, step, reset; the `wheel` handler only calls `preventDefault` with
   `ctrlKey` inside `.panel-body`.

## Contract deltas (for the orchestrator to apply)

- **C6 1.5.0**: three new actions in the post-leader table — `+` zoom in, `-` zoom out, `0` reset,
  all on the active panel; one line saying that `ctrl`+wheel is a direct gesture on the panel
  body and that `ctrl`+`+`/`-` still belongs to the browser (do not rebind); and the note that
  panel zoom/scroll is an ephemeral view and does **not** go into `layout.save`'s `json`.
- **F10**: implementation and tests in `packages/ui/src/panels/**`. A delta on the existing feature or
  a new FXX — numbering is the orchestrator's.
- No delta in C1, C3, C4 or C5.
