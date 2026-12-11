# F27 — new session via a direct chord + cwd picker by usage

Phase: 5 · Effort: S/M · Depends on: F04 (shell/keys/modal), F12 (`conversations/resolve.ts`)
Contracts: C6 (direct extras), C1 (`cwd.recent`) · Suggested ownership: `packages/ui/src/shell/**`,
`packages/ui/src/keys/bindings.ts`, `packages/daemon/src/conversations/**` + one handler in `bus/handlers.ts`
Numbering/phase: the orchestrator's decision.

## Goal

Two frictions in the session modal, requested by the operator:

1. `ctrl+t` / `cmd+t` opens a new session, like the TabStrip's `+`.
2. The `cwd` field stops being raw text and starts suggesting directories **ordered by usage**.

## Part A — direct chord for `session.new`

`ctrl+t` and `meta+t` go into `DEFAULT_DIRECT_BINDINGS` (`keys/bindings.ts`) pointing to
`ACTION_IDS.sessionNew` — the action already exists, it is the same as `+` and `leader t`. The leader engine already
captures on `keydown`/capture, so the chord is consumed before xterm.

**The chord is an extra, never the only path** — it is the rule C6 already writes for `cmd+1..9`/`cmd+w`, and
here it really bites:

- **Chrome reserves `ctrl+t`/`cmd+t` in a normal tab**: the page does not receive a cancelable event. In that
  configuration — which is today's (`:5173` in a tab) — the binding is **inert**. `+`, `leader t` and the
  palette remain what works.
- Where it can work: an **installed PWA** window, **fullscreen** with Keyboard Lock
  (`navigator.keyboard.lock`), or a desktop wrapper. All three are **unmeasured** hypotheses.
- **Measurement trap** (same family as the two in M1): Playwright/CDP delivers the key straight to the
  renderer via `Input.dispatchKeyEvent` and **goes over the browser's accelerator** — an automated
  test passes green exactly where the user cannot open any tab. Verification only
  counts with a human pressing the key in a real Chrome, a checklist as in F26.

Two behavior consequences to implement along with it:

- **Modal already open**: the chord is a no-op — it does not stack a modal nor reset the form; it only returns focus to the
  `cwd` field. Applies to `+` and to `leader t` too.
- **The terminal loses `^T`** (readline's transpose-char) while the UI is focused in a context
  where the chord arrives. A deliberate loss; record it.

Optional, the operator's decision: a second, **non-reserved** chord (`alt+t`) so that the promise
"there is a modifier shortcut for a new tab" can also be kept in a normal browser tab.

## Part B — `cwd` becomes a combobox ranked by usage

### Where the "usage" comes from (the part the audit changed)

The `sessions` table (C5) **does not work**: closing a tab calls `dropSession` → `DELETE FROM sessions`
(`persist/persistence.ts:252`). The cwd history dies along with the tab, and a new counter in C5
would be double bookkeeping.

The source is `${CLAUDE_CONFIG_DIR:-~/.claude}/projects/`, reusing the machinery of
`conversations/resolve.ts` (the directory slug is lossy — the real cwd comes from the head of a transcript).
It covers for free the usage from outside augdeck, which is precisely what gives content to the first use.
Best-effort by construction, as decision 10 requires: if it fails, the list comes back empty and the modal is today's.

Measured on this machine (19 dirs, 202 transcripts):

| Measure | Value |
|---|---|
| Full scan (up to 3 heads of 64KB per dir) | **10ms** — no cache needed |
| cwds that **still exist** | **9 of 19** |

The `isDirectory()` filter is mandatory: without it, half the list is deleted worktrees and scratchpads.

### Ranking

`uses` = no. of transcripts in the dir; `lastUsedAt` = mtime of the newest. Ordering by **frecency**
(`z` style: `uses × decay(idade)`), not by either one alone — measured: pure recency puts a
scratchpad from yesterday above the main project; pure count puts `augmented-development-space`
(76 uses, 21 days) above the project in use that day (29 uses, today).

On top of that ranking, merge with the **live sessions**: the cwd of every open tab always goes in (the active
tab's on top) — covers the new dir whose transcript has not been written yet.

### Transport (C1 1.15.0)

A request/response pair, on the model of `session.lookup`:

| `t` | `data` | Response |
|---|---|---|
| `cwd.recent` | `{ reqId, limit? }` (default 20, cap 50) | `cwd.recent.ok { reqId, items: { cwd, uses, lastUsedAt }[] }` |

Requested **when the modal opens**, not in `hello`: the data gets stale and `hello` is resent on every
reconnection. Answers per daemon and never crosses machines — the same note C1 already carries for
`session.lookup` and for `cwd` under F25.

### UI

A real combobox in place of the `<input>`: `role="combobox"` + `aria-expanded` +
`aria-activedescendant`, a listbox with `role="option"`. List open on focus (without typing anything),
substring filter as you type, `↓`/`↑` navigates, `enter` picks the active item (with no active item,
submits the form as today), `esc` closes the list **before** closing the modal (two levels), click
picks. Free text remains valid — a path outside the list creates just the same.

Item: basename highlighted + full path faded. With no suggestions, the field is exactly today's.
The placeholder coming from `resume` (`session.lookup`) stays as it is.

Collapsing home into `~` was **dropped during implementation**: the UI does not know the daemon's home, and
sending it over the protocol is a new field for a cosmetic detail. The long path truncates from the
left (the tail is what distinguishes two worktrees).

## Acceptance

1. `+`, `leader t` and the chord open the same modal; with the modal open, the chord neither stacks nor clears
   what has already been typed.
2. The modal opens with the list already sorted; navigation and selection **keyboard only**; free text still
   creates a session.
3. A directory that no longer exists does not appear in the list.
4. Without `~/.claude/projects` (or empty, or unreadable): modal identical to today's, no error in the console.
5. Unit: frecency ranking, merge with live sessions, existence filter, combobox keyboard,
   `cwd.recent` schema/golden.
6. Human checklist (not automatable — see the trap above): Chrome normal tab (expected: the chord
   does **not** fire, and the other paths work), installed PWA, fullscreen, and Windows together with F26.

## Status

Implemented in `f27/newtab-cwd-picker`, `pnpm -w build` + `pnpm -r typecheck` + 634 green tests.
**The contract bump (C1 `cwd.recent`, C6 direct extras) is still missing, and it is the orchestrator's** — the code
is ahead of the doc until then. Verified on the wire, against this machine's real `~/.claude/projects`:
`cwd.recent` answered in 8ms with 9 directories, the two from today on top, the one with 76 uses and 187h below
them, and the 10 deleted dirs out of the list. Acceptance 6 remains open: it depends on a human.
