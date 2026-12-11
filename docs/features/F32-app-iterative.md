# F32 — live panel built by iteration

Phase: 5 · Effort: M · Depends on: F31 (dedicated tools), F17 (cage)
Contracts: **C3 3.2.0** · Ownership: `packages/ui/src/panels/kinds/app/**`, `packages/ui/vite.config.ts`,
`packages/daemon/src/mcp/**`, `packages/shared/src/**`, `plugin/skills/augdeck-panels/**`
Numbering/phase: the orchestrator's decision.

## Goal

Today the model works and only at the end sends the finished panel. The operator's request is the opposite:
**the shape first, enriched by iteration** — and drill-down where they decide the level of detail.

Three pieces, all described in C3 3.2.0:

1. **Hooks** (`useState`, `useEffect`, `useMemo`, `useRef`) as globals in the cage. Without them,
   opening a section takes a round trip through the model — absurd for a gesture of looking.
2. **`state.pending`**: a reserved key that separates "fetching" from "does not exist". `null` does not work,
   because in a patch `null` removes the key.
3. **`on_action`** (`off`|`prefill`|`ask`, default `off`): the operator's click reaching the
   model through the composer, one line written without submitting (`composerText`).

## What does NOT change

No new C1 message. `panel.action` stays the same on the wire; what comes into existence is the
daemon **deciding to deliver** that event to the session, according to the `on_action` declared on the panel.
The cage does not loosen: hooks come from the preact bundle, not from `eval`.

## Scope

- Bundle `preact/hooks` into `virtual:frame-preact` (or a second virtual module) and expose the
  four hooks as globals in `APP_RUNTIME`. Measure and record the cost in bytes: C3 documents
  the runtime size and it is going to change.
- `ui_app_upsert` gains `on_action`; persist it along with the panel (it fits in `content_json`, no
  migration — same argument as C5 2.1.0).
- Daemon: on receiving `panel.action` from a panel with `on_action` other than `off`, write into the
  PTY of the owning session — `composerText(linha)` for `prefill`, `linha + "\r"` for `ask`. The line
  names panel, action and a short summary of the payload; **the full payload never goes to the terminal**.
- Skill `augdeck-panels`: teach the pattern in a few lines — shape first, `pending`, hooks only
  inside a component, and when to declare `on_action`. Short: catalog and example, not a long rule.

## Out of scope — do not anticipate

A shared theme between the UI and the cage, a CSS class vocabulary, inverting the skill's ladder,
a context menu in panel content, `ui_app_get`. They are separate conversations with the operator.

## Acceptance

1. A view with a nested component using `useState` opens/closes a section **without** any traffic
   to the daemon (assert that nothing was sent).
2. A hook called directly in the `augdeck.view` function fails visibly through F17's error
   boundary (a white rectangle is forbidden), not silently.
3. `pending` survives the shallow merge like any other key, and `patch:{pending:[]}` clears it.
4. `on_action:"off"` (and a panel without the field) writes nothing to the PTY.
5. `on_action:"prefill"` writes a line into the composer **without** submitting; the turn does not start.
6. `on_action:"ask"` submits.
7. The written line names panel and action and does **not** contain the full payload (test with a large
   payload).
8. `on_action` survives a daemon restart along with the panel, with no migration.
9. The runtime's cost in bytes is measured and reported (C3 cites 15.410; it is going to change).
10. Suite green and bigger; nothing from F31 regresses.

## Traps

- **Hook outside a component**: `preact.render(view(state), root)` calls `view` as a pure function.
  Hooks only work in a component vnode. It is acceptance 2, and the error has to be readable.
- **Writing into the PTY is writing into the operator's terminal.** Default `off`, and `ask` only when the
  panel declared it. An old panel cannot start typing into the terminal because of the upgrade.
- **Do not measure via CDP**: if you verify in the browser, `evaluate` runs outside the CSP and lies about the
  cage — the repo's history has two cases (`eval` and checksum) recorded in STATUS.
