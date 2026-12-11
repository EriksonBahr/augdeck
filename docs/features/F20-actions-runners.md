# F20 — Panel actions + runners

> **Removed in the pre-publication cut** (C1 3.0.0, C3 4.0.0, C4 3.0.0, C5 3.0.0, C6 3.0.0): panel actions, `action.invoke` and runners are gone; the `stack` kind stays, without `action` items.

Phase: 4 · Depends on: F05, F08, F10 · Parallel with: F13, F16, F17, F18
Contracts: **C3 1.1.0 (`stack`, `actions`, `Action`)**, C1 1.3.0 (`action.invoke`, `runner.*`), C4 1.1.0 (`Runner`), C6 1.2.0 (runners group) · Ownership: `packages/daemon/src/runners/**`, `packages/ui/src/runners/**`, `packages/daemon/src/mcp/actions.ts`, `packages/ui/src/panels/kinds/stack/**`, `packages/ui/src/panels/actions/**`
Origin: proposal `docs/proposals/P01-components-actions.md` (accepted).

## Goal

Panels stop being display only: they now carry **actions the operator fires**. Two
natures, and the difference between them is the whole feature — `target: "claude"` talks to the
session; `target: "shell"` runs a process **outside** Claude Code's permission system, and
that is why augdeck imposes its own gate.

## Scope

- **Freedom ladder (C3 1.3.0)**: `stack` embeds **typed** blocks (`progress`, `table`,
  `tasklist`, `mermaid`) besides text/hint/divider/action. The stack renderer must delegate each
  embedded block to the renderer of the corresponding F10 kind — reuse, do not reimplement; that is what
  preserves the rail badge and animation inside a stack.
- **Kind `stack`** (`packages/ui/src/panels/kinds/stack/`): composition of `text` (GFM),
  `hint` (secondary), `divider` and `action`. 1..20 items.
- **Footer `actions[]`** on any panel kind (max. 4).
- **`target: "claude"`**: the daemon writes into the PTY of the session that owns the panel. `submit:false`
  (default) = prefill in the composer; `submit:true` = injects with `\r`. The **button's tooltip always
  shows the exact text**, in both cases — the click is the consent and the operator needs to see
  what they signed.
- **`target: "shell"`**: **mandatory confirm**, no exception in v1, showing the resolved **command + cwd**.
  Only then does the daemon spawn the runner. `notifyClaude: "summary"` does, on exit, a 1-line
  **prefill** in the parent session's composer (`[runner make deploy] exited 0 in 84s`).
- **Runners** (`daemon/src/runners/`): plain PTY (no plugin, no hooks, no MCP — it is not an
  instrumented session), headless mirror + `attach`/replay reusing the same mechanics as F02,
  and binary frames in C1's `streamId` space. Log at
  `${AUGDECK_HOME}/sessions/<sid>/runners/<rid>.log`. Kill = SIGTERM → SIGKILL after 5s.
  Retention: **last 5 `exited` per session**; when exceeded, `runner.removed`.
- **Runners UI** (`packages/ui/src/runners/`): `runners` group in the bottom dock (C6 1.2.0),
  with its own tab strip inside the panel and the terminal rendered by **the same engine as
  F05** (reuse `terminal/`, do not reimplement).

## Out of scope

Per-repo command allowlist (an evolution of the confirm); "promote runner to a Claude session";
a panel button that answers the model without a pending call (that is `action target:"claude"` with pre-formatted
text — do not create a third mechanism).

## Acceptance

1. **The shell confirm is inescapable.** Clicking a `target:"shell"` action NEVER spawns without
   confirmation; the dialog shows the resolved command and cwd; cancelling leaves no process and no
   runner. Test: fire 20 clicks/`enter` and assert zero spawns without confirm. Rationale to
   record in the code: shell bypasses Claude Code's permissions, so this gate is the only one.
2. **Prefill vs submit.** `submit:false` leaves the text in the composer without sending (the TUI shows the
   line, the turn does not start); `submit:true` sends. In both cases the button's tooltip contains the
   exact text. Validate with real `claude`.
3. **`notifyClaude:"summary"` does not leak the log.** On finishing, 1 line with
   command, exit code and duration reaches the composer — and **nothing** from stdout/stderr enters the model's context.
   Test: a runner that spits out 1MB; assert that the injected text is the single line and that the full
   log only exists in the file.
4. **Retention**: with 8 finished runners in the same session, the 5 most recent remain; the
   others go away with `runner.removed` and the log is removed.
5. **Multi-runner (C6 1.2.0)**: 3 simultaneous runners in the same session → 3 tabs in the panel's
   strip, order `running` first and `exited` by recency, truncated monospace label, glyph
   spinner/✓/✗ with exit code. Keyboard with the panel focused: `←`/`→` switches, `enter` focuses the
   runner's terminal, `x` kills. The collapsed rail shows a badge (running counter, `✗` if
   any failed) and **nothing auto-expands**.
6. **Isolation**: one session's runners do not appear in another (same filter as panels); the
   runner does not receive plugin/hooks/MCP; killing a runner does not affect the parent session.
7. **Pre-F20 gating**: while this feature is not merged, kind `stack` and `actions`
   respond `isError "not yet enabled"` (same as `html`/`ui_layout_suggest`).
