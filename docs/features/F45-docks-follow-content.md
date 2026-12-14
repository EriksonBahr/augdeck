# F45 — Docks follow their content

Phase: 7 (product polish) · Effort: S · Depends on: F44 · Contract: C6 5.2.0 ("Layout")

## Why

- A session's panels sat behind a collapsed rail: nothing said they were there, and every session
  switch needed a click to see them.
- A dock opened by hand stayed open over sessions with no panel, taking a third of the terminal.
- A collapsed fleet said nothing about a session waiting for the operator.

## Behaviour

| Case | Context dock |
|---|---|
| Active session has panels in the context dock | expanded |
| Active session has none | collapsed |
| Operator collapses it (rail, `leader i`) | stays collapsed for that session |
| Operator expands it with no panel | stays expanded for that session, showing "no panels" |
| A new `panel_id` arrives for a session whose dock the operator collapsed | expanded again, the new panel active |
| A panel already there is updated | nothing changes |
| The last panel is removed and the operator made no choice | collapsed |
| Another session becomes active | that session's own case applies |
| Zen | nothing expands; leaving zen applies the case |
| `leader g` (diff), `leader e` (expand) | as today: they bring a panel, so the dock shows |

| Rail, while collapsed | Count | Look |
|---|---|---|
| context | panels of the active session in the dock; none at 0 | neutral, above the progress badge |
| fleet | sessions in `needs_you`; none at 0 | `--attention` on `--on-accent` text |

- The operator's choice is per session, kept in the viewer, lost on reload.
- `ui.context` is still saved (C6); on load the rule decides again once sessions and panels arrive.
- The fleet never expands on a state change.

## Module

- Pure rule in one file under `packages/ui/src/shell/`: given the active session, its context
  panel ids, the operator's choices and an event (session changed, panels changed, operator
  toggled), it returns whether the dock is expanded and the choices to keep. No React, no store.
- The shell applies it in one place; `toggleGroup('context')` records the choice there.
- `DockRail` reads the counts through selectors; it holds no state.
- Counts carry `data-testid="rail-count-sidebar"` and `data-testid="rail-count-context"`.
  `.dock-rail-badge` stays the progress badge.

## Acceptance

1. Unit tests on the pure rule: every row of the first table.
2. Component tests: the dock expands when a session with a panel becomes active and collapses for
   one without; a collapse by the operator survives a panel update and ends on a new panel; the
   rail counts and their absence at 0 and while expanded; the `TerminalHost` node is the same
   before and after every one of these changes (C6).
3. `pnpm -w build && pnpm -w typecheck && pnpm -w test` exit 0.
4. `pnpm e2e --tags "@smoke or @layout or @panels or @expand or @diff or @fleet"` after a build,
   and `pnpm e2e:desktop`. Steps that open the context dock by toggling it become state-aware:
   they end with the dock open whatever it was. No expectation is weakened.
5. A scenario for the rule: a session draws a panel and the dock shows it with no gesture; a
   session without panels has it collapsed; the collapsed rail shows the count.
6. Human check: switching between a session with panels and one without re-fits the terminal
   without a visible jump of its content.

## Traps

- The dock's width changes the terminal's columns: each session is re-fitted when it comes into
  view, so a session keeps the width that goes with its own dock.
- The rule must not run while the layout is still loading, or the saved layout and the rule fight.
- A `progress` panel is upserted every few seconds: only a new id counts as new.
- Restoring the saved layout passes `context` through the rule instead of waiting for the load
  to end: whichever of the restore and the first session lands first, the rule decides last.
- With no active session there is nothing to follow: the dock keeps what it was saved or toggled
  to, so a reload with no session still brings back an open dock.
- `leader g` and `leader e` record an expansion like a toggle; otherwise the next upsert of a panel
  already there collapses again a dock the operator had collapsed.
- "The new panel active" lives in `PanelHost`: a panel that arrives behind a dock collapsed over
  other panels (the operator's choice, or zen) is selected. Several at once: the last.
- The rule is fed before paint (`useLayoutEffect`), so a session and its dock change in one frame.
- The fleet rail counts every live session in `needs_you`, scoped or not: a count of the scoped
  list would hide exactly the session outside it.

- The dock opens in the same frame as the session switch, so the terminal's host is resized while
  its attach is in flight and that resize cannot be sent. `terminal/session.ts` re-fits the focused
  view when the attach is answered; without it the terminal keeps the old width under the dock.

## Ownership

| Files |
|---|
| `packages/ui/src/shell/**`, `packages/ui/src/panels/{selectors.ts,index.tsx,progress-badge.ts,PanelHost.tsx}`, `packages/ui/test/{shell,panels}/**`, `e2e/**` |
