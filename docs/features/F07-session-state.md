# F07 — State machine + badges + fleet sidebar

Phase: 2 · Depends on: F03, F04, F06 · Parallel with: F09, F10, F15
Contracts: **C4 (full)**, C1 (session.upsert/focus), C2 (events) · Ownership: `packages/daemon/src/state/**`, `packages/ui/src/fleet/**`, + replace the TabStrip badge placeholders (coordinated: only the icon/badge components in `packages/ui/src/shell/tab-badge.tsx`)

## Goal

Session states 100% derived from events (C4) and visible on three surfaces: tab icon, fleet sidebar, global counters.

## Spec (daemon)

- `state/reducer.ts`: pure function `(Session, HookEvent|LifecycleEvent) → Session` implementing the C4 table in full (incl. `needsYou` as a set, unread on unfocused Stop — the daemon knows the focus via `session.focus`, precedences, compacting, bgTasks).
- `state/manager.ts`: consumes F06's `hookEvent` + F02's exits + C1 actions (`focus/park/resume/...`); applies the reducer; emits `session.upsert` only if it changed (shallow compare); keeps a Map in memory (persistence comes in F12 — leave an `onSessionChanged` hook point).
- `MessageDisplay` → `activity.lastMsgPreview` (140 chars, strip ANSI).

## Spec (UI)

- `tab-badge.tsx`: exact C4 visual map (animated ⋯, pulsing ●, unread dot, ⏸, ✕, compacting sublabel).
- Fleet sidebar (Dockview `sidebar` group): **grouped by `cwd`** — several sessions in the same
  repository is the normal case for this product and a flat list buries that. A header per group
  with the shortest label that still distinguishes it from the other visible ones (`api` only becomes `acme/api`
  if another `api` exists), a counter when there is more than one session, and the group inherits the rank of the
  most urgent session it contains. Inside the group: one row per session — name, state, `goal` (via ui_status), current activity ("⚙ Bash · 2m14s", live clock), preview of the last msg (needs_you/unread), counters at the top (N working · N waiting for you · N unread). Click → focus tab. Ordering: needs_you > working > unread > idle > parked > dead.
- Focus tab → `session.focus` (clears unread server-side; C4).

## Acceptance

1. Reducer table tests: ALL C4 transitions + precedences (e.g.: Stop with a pending ask keeps needs_you; PostToolUse clears only source=permission).
2. Scripted real scenario (claude + plugin): prompt → ⋯; tool that requires permission → ● + preview; approve in the TUI → ⋯; Stop with the tab unfocused → unread dot; focus → clears. Each step reflected in <300ms.
3. The sidebar reorders live as states change; counters match.
4. `session.upsert` does not spam: typing/stream does not generate upserts (only transitions and activity updates throttled to 1/s).
