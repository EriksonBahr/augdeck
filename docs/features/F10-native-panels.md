# F10 — Native panels (markdown/mermaid/diff/table/tasklist)

Phase: 2 · Depends on: F04, F08 · Parallel with: F07, F09, F15
Contracts: C1 (panel.*), C3 (content shapes) · Ownership: `packages/ui/src/panels/**`

## Goal

First-class React renderers for the kinds Claude can declare — fast, themeable, no iframe (kind `html` is F17).

## Spec

- `PanelHost`: listens to `panels` from the store; mounts panels as Dockview tabs in the `placement` group (default `context`); title + relative timestamp + close button (`panel.close`) + pin (pinned does not close in future cleanups).
- **Per-session filter**: shows the focused session's panels; switching tabs switches the set (state preserved in the store, components unmounted — cheap). A pinned panel appears in all tabs.
- Registry per kind (`panels/kinds/*.tsx`):
  - `markdown`: react-markdown + remark-gfm, sanitized (no raw HTML), links open `target=_blank`.
  - `mermaid`: lazy import of `mermaid`; render with try/catch — an error shows the source code in a block + a short message (never breaks the panel); re-render on update by content diff; mermaid dark theme aligned with the app.
  - `diff`: diff2html (unified→side-by-side toggle), accepts both C3 shapes.
  - `table`: simple table with sticky header; >200 rows → virtualize (simple manual window; no new lib).
  - `progress`: a real CSS bar with an **animated transition** between updates (the UI animates, the model
    only sends numbers); label, `current`/`total` + `unit`, `latest`, distinct visuals for
    done/failed, and a pulsing bar when there is no `total`. Collapsed, it feeds the rail badge (C6 1.4.0).
  - `tasklist`: visual checklist (todo ○ / doing ◐ animated / done ● / blocked ⊘ red), note in a tooltip/secondary line; count in the panel title.
- In-place update: the same `panel_id` re-renders without blinking (normal React reconciliation; no key reset).
- Overflow: each panel with its own scroll; wide content never leaks horizontally into the app.

## Acceptance

1. Real sequence: Claude creates the `tasks` panel, updates status 3× → the panel reflects each update <100ms, no flicker, the tab does not duplicate.
2. Valid mermaid renders; invalid shows the fallback with the source — the app stays alive.
3. A 2000-line diff opens smoothly; a 1000-row table likewise (virtualized).
4. Session A's panels do not appear in session B; pinned appears in both.
5. 20 hidden panels (unfocused sessions): the DOM does not contain them (verifiable unmount).
