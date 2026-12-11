# F31 — dedicated tools for the live panel

Phase: 5 · Effort: S/M · Depends on: kind `app` (C3 2.2.0), F08 (MCP server), F15 (skill)
Contracts: **C3 3.0.0** · Ownership: `packages/daemon/src/mcp/**`, `packages/shared/src/**`,
`plugin/skills/augdeck-panels/**`
Numbering/phase: the orchestrator's decision.

## Goal

The operator observed the model delivering a table and text where an app fit. The cause is not the model:
`app` was **a value of an enum** inside `ui_panel_upsert`, and a tool description is in the context of
every session while a skill loads conditionally. A capability without a name of its own is a capability that
nobody finds.

`ui_app_upsert` + `ui_app_state` become the visible pair; `app` leaves the enum of
`ui_panel_upsert`, which points to them in its own description.

## Boundary that cannot be crossed

**The `kind` `"app"` keeps existing on the wire and in the database.** `panelKindSchema` (C1 `Panel`), C5's
`content_json`, the `panels/kinds/app/**` renderer and persistence stay **exactly** as
they are. What leaves is the value accepted in the **tool input** of `ui_panel_upsert`. Confusing the two breaks
rehydration of existing panels and the protocol schema.

## Scope

1. `ui_app_upsert(panel_id, title, view, state, placement_hint?, pin?)` — the button lives in the
  view, with `augdeck.action`. Today's limits: view <=64KB, state <=32KB serialized, with the
  same error message naming the limit.
2. `ui_panel_state` → **`ui_app_state`**, same shape and same shallow merge.
3. `ui_panel_upsert`: the enum loses `app`; the description now names `ui_app_upsert` for a panel
  that changes or needs a control. A payload with `kind:"app"` responds with an actionable `isError` pointing to
  the right tool, instead of "invalid content".
4. The same `panels.html` gate as F17 (revoking one revokes the other) and the same cage.
5. Skill `augdeck-panels`: the `app` section and the ladder now talk about the new tools. No
  text may keep saying `ui_panel_upsert kind:"app"`.

## Out of scope (it is the next conversation, with the operator)

A shared theme between the UI and the cage; a class vocabulary inside the `srcdoc`; inverting the skill's
ladder; a `panel.state` producer in the daemon. **Do not anticipate any of this** — this feature is the door,
not the decoration.

## Acceptance

1. `ui_app_upsert` creates an `app` panel that renders, and `ui_app_state` updates it without recreating the iframe.
2. `ui_panel_upsert` with `kind:"app"` refuses with a 1-line message that **names** `ui_app_upsert`.
3. `ui_panel_upsert` keeps accepting the other 9 kinds with no behavior change.
4. An **already persisted** `app` panel (database with `kind:"app"` in `content_json`) rehydrates and keeps
   accepting patches after a restart — the wire boundary intact.
5. The 64KB/32KB limits keep refusing with the message that names the limit.
6. With the `panels.html` gate off, `ui_app_upsert` is refused with the same message as today.
7. A nonexistent panel, or one of another kind, in `ui_app_state`: `isError` distinguishing the two cases and
   naming `ui_app_upsert` as the creation path.
8. No occurrence of `ui_panel_state` is left in code, test, fixture or skill.
9. Unit + the existing `app` panel e2e adapted; suite green and bigger.

## Traps

- **`panelKindSchema` is not the tool's enum.** If you remove `app` from it, you break C1 and C5.
- The existing tests of the `app` kind use `ui_panel_upsert kind:"app"`; migrating them is part of the work,
  and a test that only switches the name without exercising the new path proves nothing.
- The test that pins contract versions compares `CONTRACT_VERSIONS` with the headers: C3 has already gone
  to `3.0.0` by me, along with the header.
