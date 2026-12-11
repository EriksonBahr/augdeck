# P01 — Explicit component vocabulary + `action` + runners

> Its `action` and runner half (F20) was **removed in the pre-publication cut** (C3 4.0.0); the explicit schemas and the `stack` kind stay.

Status: proposal (author: architecture session; decision and incorporation into the contracts: orchestrator)
Affects: C3 (→1.1.0), C1, C4, C6, F10 (light), new feature F20 · MVP: **does not change** (except item 1, recommended right away)

## Motivation

Two problems in the current MCP:

1. **Implicit vocabulary.** `ui_panel_upsert.content` is `z.union([string, record])` with the per-kind shapes in a `describe` string. The JSON Schema the model sees does not enumerate the components — clarity depends on a compressed hint.
2. **Display-only vocabulary.** The only interactive element is the `ui_ask` option. Panels do not carry actions: you cannot declare "a button that runs the deploy" nor "a button that sends a text/slash command to Claude".

## 1. Make schemas explicit (do it NOW, before F10 freezes renderers)

Replace `content` with a zod **discriminated union** over `{kind, content}` — the resulting JSON Schema enumerates each kind with its exact shape (`oneOf`), and the description of each arm gets a minimal example. No semantic change; C3 stays 1.0.x (clarification), fixtures unchanged.

## 2. Component vocabulary (C3 → 1.1.0)

Mapping of the concepts (button/text/hint/action):

| Concept | Where it lives | Semantics |
|---|---|---|
| `button` (choice) | **only** in `ui_ask.options` | returns `choice_id` to the model — it exists because there is a pending blocking call |
| `text` | kind `markdown` or `stack` item | GFM block |
| `hint` | `stack` item | secondary/dimmed text (guidance, not content) |
| `action` | `stack` item **or** `actions[]` of any panel | **side-effect** button — returns nothing to the model synchronously (there is no pending call on a panel) |

New kind `stack` (explicit composition):

```ts
Content["stack"] = { items: Component[] }            // 1..20
Component =
  | { type: "text",  md: string }
  | { type: "hint",  text: string(<=200) }
  | { type: "divider" }
  | { type: "action", action: Action }

// and in any panel (optional, footer):
ui_panel_upsert += { actions?: Action[] (<=4) }

Action = { id: slug, label: string(<=40), style?: "primary"|"danger"|"neutral",
           target: "claude" | "shell",
           // target "claude": injects into THIS session's terminal (free text or slash command)
           claude?: { text: string(<=500), submit?: boolean },   // default submit:false = prefill
           // target "shell": runs in a RUNNER (sub-terminal; never in Claude's session)
           shell?:  { command: string(<=500), cwd?: string, notifyClaude?: "off"|"summary" } }
```

Semantics of the targets:

- **`claude`**: the daemon writes into the session's PTY. `submit:false` (default) = prefill in the composer — the operator reviews and presses enter; `submit:true` = sends directly (the click is the consent; the button's tooltip ALWAYS shows the exact text). Slash commands work (`/compact`, `/review`…). It goes through Claude Code's normal loop/permissions — low risk.
- **`shell`**: **bypasses Claude Code's permission system** (the daemon spawns directly), therefore augdeck imposes its own gate: **mandatory confirm on click** showing command + cwd, no exception in v1 (a per-repo allowlist is a later evolution). Runs in a runner (below). `notifyClaude:"summary"` → on finishing, a 1-line prefill in the parent session's composer: `[runner make deploy] exited 0 in 84s` — the full log stays OUT of the model's context (zero tokens); only the outcome comes back, and by the operator's hand.

## 3. Runners (the UX of the "other terminal")

It is **not** a session tab (the fleet is for Claude sessions) and it does **not** run inside the central terminal (which is Claude's). Runner = a plain daemon PTY, rendered with the SAME engine as the TerminalHost, in a **"Runners" group in the bottom dock**:

- **Several simultaneous runners = a tab strip of its own INSIDE the Runners panel**: same mechanics as the session tabs (switch, close, local MRU), but a deliberately distinct look so it is never confused with the fleet — smaller tabs, monospace label with the truncated command, status glyph in place of the state badge (spinner running · ✓ · ✗ with exit code); runners have no C4 state machine (no needs_you/unread). Order: running first, then exited by recency. Keyboard with the panel focused: ←/→ switches, `enter` focuses the runner's terminal, `x` kills/closes. Scoped per parent session (filters by the active tab, like panels).
- Obeys C6 1.1.0: collapsed = rail with a badge (running counter / red ✗ if any failed); expanded = panel with the mini-tabs. Nothing auto-expands — a new runner pulses on the rail.
- No plugin/hooks/MCP in the runner (it is not an instrumented session); reuses C1's binary framing (`streamId`) and the headless attach/replay. Retention: last 5 exited per session; log at `${AUGDECK_HOME}/sessions/<sid>/runners/<rid>.log`.
- Kill via the mini-tab's X (SIGTERM→SIGKILL 5s).

## 4. Contract deltas (for the orchestrator to apply)

- **C3 1.1.0**: kind `stack`, `actions?` on panels, shape `Action`, the instructions gain 2 lines (when to use an action; never ask for an action for what the model itself can run via Bash — actions are for what the OPERATOR decides to fire, e.g.: deploy, or conversation shortcuts).
- **C1**: client→server `action.invoke { sid, panelId, actionId }` and `runner.kill { rid }`; server→client `runner.upsert { runner }` (+ runner attach reuses `attach` with `rid` in place of `sid` OR a dedicated `runner.attach` message — the orchestrator's decision); binary frames share the `streamId` space.
- **C4**: `Runner = { rid, sid, command, cwd, status: "running"|"exited"|"killed", exitCode?, startedAt, endedAt? }` (its own map, not inside Session).
- **C6**: Runners group in the bottom + rail badge.
- **F20-actions-runners** (phase 4, depends on F05+F08+F10; parallel with F13/F16/F17/F18): full implementation + tests (incl. shell confirm, prefill vs submit, notifyClaude, retention).

## Outside this proposal (recorded so it is not forgotten)

A panel button that "answers the model" without a pending call = in practice `action target:"claude"` with pre-formatted text ("I chose X") — do not create a third mechanism. A runner becoming a full Claude session ("promote runner") stays for after F20, if usage asks for it.
