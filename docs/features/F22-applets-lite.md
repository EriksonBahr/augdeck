# F22 — Applets-lite (panels that update themselves without the model in the loop)

> F20, whose runner pool this spec reuses, was removed in the pre-publication cut: the Execution section needs an executor of its own before this can be built.

Phase: 5 · Depends on: F20 (runners + actions), F10 (renderers), F24 (feedback) · Parallel with: F21
Contracts: C3 (applet registration), C5 (config + registration persistence), C1 (`panel.upsert`) · Ownership: `packages/daemon/src/applets/**`, `packages/ui/src/applets/**`

## Goal

The 33 status questions measured in the sweep cost **one model turn each**. An applet is the
answer staying on screen by itself: a command that runs on a cadence, a mapping from the output to
a typed panel, and no model in between.

The "lite" cut is what makes this feasible to build and safe to run: an applet is **not** a
plugin, does not run arbitrary user code in the daemon and has no UI of its own. It is a persisted
`{ command, cadence, mapping }`, and the result is a typed panel that already exists.

## Spec

### Registration

- An applet is declared by the model with `ui_applet_register` (C3, **contract to be bumped when this
  feature is dispatched** — the orchestrator does that, not the agent):
  ```ts
  { applet_id: slug, title: string(<=60),
    collect: { command: string(<=500), cwd?: string, timeout_s?: number },
    every_s: number,            // >=30, and the daemon enforces the floor
    map: "json" | "lines" | "exit_code",
    panel: { kind: "progress"|"table"|"tasklist"|"other", panel_id: slug, placement_hint? } }
  ```
- Persisted in C5 (the registration survives a restart; the applet starts running again at boot).
- Maximum of **4 applets per session** and **1 concurrent execution per applet**: an applet that
  overruns its cadence does not pile up, it skips the tick and counts the skip.

### Execution

- Reuses F20's runner pool. An applet **is** a runner with a cadence, with no visible tab.
- Does `collect` run with the same confirm-by-consent as F20? **No**: consent is at
  registration. Registering an applet shows the exact command to the operator and asks for confirmation **once**;
  after that it runs on its own. Without that confirm, a `ui_applet_register` would become silent arbitrary
  execution every 30s, which is the worst primitive this project could gain.
- Failure (exit≠0, timeout, unmappable output) does not bring the applet down: it marks the panel with
  `state: "failed"` and keeps the last good reading visible, with its time.
- Backoff: 3 consecutive failures → cadence ×4 until a good execution.

### Mapping

- `json`: the output is JSON and becomes the `content` of the chosen kind, validated by the kind's schema. If it does not
  match → `other` + auto-feedback (the same path as C3 1.5.0), which is how we find out which kind
  is missing.
- `lines`: each line becomes a row of a one-column `table`, or a `tasklist` item if it matches
  `^\[(x| )\]`.
- `exit_code`: green/red in a 1-unit `progress`. It is the "is it up?" mapping.

### Reference applet: `deploy-status`

The only one that ships with the feature, because a primitive without a real use is an unvalidated
primitive. `collect: gh run list --limit 5 --json status,conclusion,displayTitle`, `map: json`,
`table` panel. It serves as acceptance and as an example in the skill.

## Acceptance

1. Registering an applet shows the exact command and **runs nothing** until the operator confirms.
   Refusing leaves the registration nonexistent, not disabled.
2. `deploy-status` registered in a real session updates the table on its own, with the model idle,
   for ≥3 cycles.
3. Kill the daemon and bring it up again: the applet starts running again without a new confirmation (the consent
   was persisted) — and **no** applet runs before the boot finishes.
4. A command that fails 3× in a row: the panel marks `failed`, keeps the last good reading with its time,
   and the cadence quadruples (measured in the log, not estimated).
5. An applet whose execution overruns the cadence does not pile up: 2 ticks during a 90s execution with
   `every_s: 30` produce 1 execution and 2 counted skips.
6. JSON output that does not match the declared kind becomes `other` + 1 auto-feedback (dedup by shape).
7. `every_s` below the floor is raised to the floor, with no error — the cadence belongs to the daemon, not the model.
8. 4 applets registered + a fifth: the fifth returns `isError` naming the limit.

## Out of scope

- An applet that runs without a session (daemon-global): no owner, no cwd, no clear consent.
- An applet that writes (deploy, migrate). `collect` is read-only; acting remains an `action` with
  confirm, where the operator is at the click.
- A template language in the mapping. If `json|lines|exit_code` does not cover it, the right thing is a new
  kind — and `other` already flags that on its own.
