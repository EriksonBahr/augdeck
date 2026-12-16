# C4 — Session state machine

Version: 3.2.0 · Consumers: F02, F03, F07, F12, F13, F14, F29, F33, F47 · Edited only by the orchestrator.

## Shape (single source: `@augdeck/shared/types.ts`)

```ts
Session = {
  sid: string,                    // augdeck id (nanoid), stable forever (the tab's identity)
  name: string,                   // display; default = basename(cwd)
  cwd: string,
  claudeSessionId?: string,       // last Claude Code session_id (rebound on every resume)
  state: "starting"|"working"|"needs_you"|"idle"|"parked"|"dead",
  needsYou: Array<"permission"|"elicitation"|"idle_prompt">,  // active sources
  flags: { unread: boolean, compacting: boolean, bgTasks: number, keepHot: boolean },
  gid?: string,                   // group (F29); absent = loose, top-level tab
  goal?: string,                  // via ui_status (C3)
  activity?: { lastTool?: string, lastMsgPreview?: string, since: number,
               toolStartedAt?: number },   // present = tool still in flight
  createdAt: number, lastEventAt: number, parkedAt?: number,
  lastActiveAt?: number,          // F33: last REAL activity (see below); absent = read lastEventAt
  archivedAt?: number,            // F33: present = in the history, out of every visible list
  restoredAt?: number             // F33: last return from the history; restarts the archive clock
}

// Group (F29): a folder of sessions the operator names. It has NO state machine — no
// needs_you, no unread, no parking. Every group indicator is derived from the members, always.
Group = { gid: string,          // nanoid, stable identity forever
          name: string,         // display; editable; unique case-insensitively (see rules)
          createdAt: number }
```

## Group rules (F29)

1. A group has **0..n** sessions. Empty is legal and **is not collected**: the operator created it on
   purpose, and vanishing under their cursor when the last session leaves is the surprise we refuse.
2. A `gid` pointing to a nonexistent group = **loose**. A viewer never invents a group the daemon did not
   send.
3. Removing a group **does not remove sessions**. The sessions become loose. Destroying work because a
   folder closed is out of the question.
4. `name` is display, `gid` is identity: renaming moves no one and nothing on the wire keys by
   name. But the name is **unique** (trim + case-insensitive), because creation by typed name
   must be unambiguous and two `release` in the dropdown help nobody.
5. A group does not enter parking eligibility nor `needs_you` precedence: the session is what has
   state. A group with 3 `needs_you` sessions shows 3, it does not become `needs_you`.

## States and transitions (events from C2, actions from C1)

| From → To | Trigger |
|---|---|
| (spawn) → `starting` | daemon creates PTY |
| `starting` → `idle` | `SessionStart` |
| `idle`/`needs_you` → `working` | `UserPromptSubmit` |
| `working` → `working` (watchdog) | `PreToolUse` writes `activity.toolStartedAt`; `PostToolUse`/`PostToolUseFailure` erase it. Does **not** change `state`. No surface reads it since 3.1.0 |
| `working` → `needs_you` | `PermissionRequest` · `Elicitation` · `Notification`(idle/permission matcher). The idle notification counts only from `working`; in any other state it changes nothing: not `state`, not `needsYou`, not `lastEventAt` |
| `needs_you` → `working` | source resolved AND turn still active (`PostToolUse` after permission, `ElicitationResult`) |
| `working` → `idle` | `Stop` / `StopFailure` (if the tab is unfocused → `flags.unread = true`) |
| (new) → `parked` | `session.create` with `asleep` (C1 3.6.0): an imported conversation, without a process until it is opened |
| `idle` → `parked` | parking policy (F13) or manual `session.park` |
| `parked` → `starting` | `session.resume` or first `attach` (spawn `claude --resume <claudeSessionId>`; a conversation that never took a turn has no transcript and starts fresh in its folder) |
| any → `dead` | unexpected `SessionEnd` or PTY exit (except a deliberate park) |
| `dead` → `starting` | `session.resume` (tries `--resume`; without claudeSessionId → new session with a warning; a conversation that never took a turn has no transcript and starts fresh in its folder) |

Precedence rules: `needs_you` is a **set of sources** — the state only leaves `needs_you` when the set empties. `flags.compacting` turns on at `PreCompact`, off at `PostCompact` (does not change `state`). `flags.unread` clears with `session.focus`.

## Parking eligibility (used by F13)

`state === "idle"` && `!flags.keepHot` && `flags.bgTasks === 0` && `needsYou.length === 0` && `now - lastEventAt >= policy.idleMinutes`.

## Last activity and history (F33)

`lastEventAt` is "last event" and remains the parking clock. `lastActiveAt` is **work in the
conversation**, and it is what every list shows as "last activity".

- **Moves `lastActiveAt`**: `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`,
  `PermissionRequest`, `PermissionDenied`, `Elicitation`, `ElicitationResult`, `SubagentStart`,
  `SubagentStop`, `TaskCreated`, `TaskCompleted`, `Stop`, `StopFailure`, `PreCompact`, `PostCompact`.
  And the creation of the tab (operator intent).
- **Does not move it**: `SessionStart` (every lazy resume fires one), `SessionEnd`, `Notification` (an idleness
  reminder is absence of work), `MessageDisplay` (a resume can redraw old
  messages), park, resume, kill, PTY exit, boot/rehydration and `session.restore`.
  Opening an old tab does not make it look new.
- The displayed value is `lastActiveAt ?? lastEventAt` — a daemon earlier than 2.3.0 does not send the field.

**Archive eligibility** (the F33 loop evaluates it every 60s, with each daemon's `config.json`):
`archivedAt` absent && `sid` is not the focused one && `state ∉ {working, needs_you}` && `needsYou.length === 0`
&& `flags.bgTasks === 0` && `!flags.keepHot` && `now - max(lastActiveAt, restoredAt) >= afterDays`
&& `now - lastEventAt >= policy.idleMinutes` (the parking window: a tab that was just opened,
parked or resumed does not vanish from under the cursor).

- Archiving = park if alive (same path as F13, including the reducer's veto) + `archivedAt`.
  Nothing else changes: `claudeSessionId`, `gid`, snapshot and row stay. It is not a `state` transition.
- Restoring = erase `archivedAt` and write `restoredAt`. The state stays `parked`/`dead`, the resume
  stays lazy, and `lastActiveAt` is not touched — restoring is not work. `restoredAt` gives the session
  a fresh `afterDays`; left unused, it goes back to the history after it.
- An archived session does not appear in the tab strip, fleet, group statistics, notification or
  badge: the viewer only sees it via `session.history` (C1 2.5.0). A group is still just a folder — the
  archived member keeps its `gid`, and a `group.remove` loosens it like any other.

## Visual mapping (tab strip / fleet sidebar — F07/F14 follow it to the letter)

| Condition | Tab icon |
|---|---|
| `working` | animated ⋯ |
| `needs_you` | pulsing ● (alert color) |
| `idle` + `unread` | discreet dot (unread style) |
| `idle` read | nothing |
| `parked` | ⏸ |
| `dead` | ✕ |
| `flags.compacting` | sublabel "compacting…" |
| `flags.bgTasks > 0` | background work counter, **added to the state icon** (does not replace it): the session can be `idle` with subagents running, and showing only "idle" lies to the operator. Applies on the tab and in the fleet; in the fleet ordering, background weighs more than plain idle |

## Rules

1. The reducer (F07) is a **pure function** `(session, event) → session` in `packages/daemon/src/state/reducer.ts`, covered by table tests.
2. Every transition emits `session.upsert` (C1) and persists (C5, from F12 on).
3. Message preview (`MessageDisplay`) is best-effort: its absence cannot break anything.

## Changelog

- 3.2.0 — a session can be born `parked` (F47): imported asleep, it starts at its first `attach` like
  any parked one. No new state.

- 3.1.0 — The decision taskbar leaves (F09, C6 5.0.0): `needs_you` no longer maps to a chip,
  and the stalled-tool chip goes with it. States, transitions and the shape do not change;
  `activity.toolStartedAt` is still written and nothing reads it.

- 3.0.1 — A conversation that never took a turn has no transcript: `parked`/`dead` → `starting`
  starts it fresh in its folder instead of `--resume`.
  The idle notification counts only from `working`; elsewhere it changes nothing, so parking can fire.

- 3.0.0 — **pre-publication cut.** The `Runner` shape leaves with the runners (F20): a panel
  button ran a shell command outside Claude Code's permission system, which the security review
  flagged, and the product does not need that surface. The `tests` source of `needsYou` leaves
  with the test panel and its commit notice (F23), which built one workflow's opinion into the
  product. Every source left is now one Claude Code raises through a hook; the daemon raises none
  from its own policy. MAJOR because a shape and an accepted value are removed: a viewer at this
  version refuses a `session.upsert` from an older daemon that still carries `tests`. Group rule 2
  no longer cites C1's `layout.apply`, which left with named layouts in the same cut (C1 3.0.0);
  the rule itself is unchanged.

- 2.3.0 — `lastActiveAt`, `archivedAt`, `restoredAt` and archive eligibility (F33).
  `lastEventAt` did not work as "last activity": lazy resume, `SessionStart`, park and kill
  move it, so any old tab the operator opened started looking current. A field of its own
  instead of changing `lastEventAt`, because parking **needs** opening a tab to restart its
  clock — otherwise a tab resumed now would be parked on the next tick. MINOR: the three fields are
  optional on the wire.

- 2.2.0 — `Group` shape and `Session.gid` (F29). The fleet already grouped by `cwd`, which is derived and
  is not intent: "the release sessions" is not a directory. A group is a first-class
  entity because the operator asked for `0..n` — an empty group does not survive a name derived from a member.
  MINOR: optional field, a session without `gid` behaves exactly as today.

- 2.1.0 — `MetricsRow` removed: the resources panel that consumed it left with the bottom dock
  (C6 2.0.0). Process-tree measurement is still alive in the daemon — it is what gives the number
  of RAM freed on park.

- 2.0.0 — `ask` source removed from `needsYou` (C1 2.0.0 took out `Ask`). The transitions that cited it
  go with it; `permission`, `elicitation`, `idle_prompt` and `tests` stay the same.

- 1.4.0 — `tests` source in `needsYou` (F23): commit/push with no green run since the last edit. It is
  the only source the **daemon** raises from its own policy, not from a Claude Code
  event — that is why it needs an explicit path in the manager (`sourceAdded`/
  `sourceCleared`) instead of being born from the hooks reducer.

- 1.3.0 — `activity.toolStartedAt`. Without it there is no way to tell "tool running for 12min" from
  "last tool finished 12min ago", and the watchdog chip would lie in half the cases. It is the minimal
  field: the UI decides the threshold and the text, and the kill action waits for the runner infra.

- 1.2.0 — `flags.bgTasks` enters the visual mapping. The reducer had kept it since F07, but
  no surface drew it: a session orchestrating subagents showed up as "idle".
- 1.1.0 — `Runner` shape (F20, phase 4), in its own map outside `Session`. Origin: proposal P01.
- 1.0.0 — initial.
