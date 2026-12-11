# Night mission — 2026-08-03

> Historical. F18, F20, F23 and `notes/f23-hook-payload.md` left in the pre-publication cut
> (`STATUS.md`, "Now").

Orchestrator report. Everything below was verified by me; an agent's account is not evidence,
and where I could not verify, it says I could not.

## 1. What merged

Chronological order. `pnpm -w build && pnpm -w typecheck && pnpm -w test` green before every
merge — the suite went from **466** to **600** tests over the night.

| # | Delivery | Commit | Evidence |
|---|---|---|---|
| 1 | Risk no. 1 via the mechanical path (C2 1.1.0) | before the night, measured during it | Table in section 2 |
| 2 | TodoWrite mirror in an ambient panel | `bf2525b` | `hooks/todos.ts`; curated `tasks` takes precedence over `todos` |
| 3 | **F20** — panel actions + runners | `915a959` | Merge without conflict; 4 seams applied by me |
| 4 | `Panel.actions` end to end (C1 1.10.0, C5 1.3.0) | `09a4762` | F20's blocker closed; test on the wire and on restart |
| 5 | Long-tool watchdog (C4 1.3.0) | `11c66c0` | 7 new tests: threshold, tool that returned, session that left `working` |
| 6 | **F24** — feedback reporter | `90ef593` | 20 tests; sync against a local git repo, never the real remote |
| 7 | `other` kind + auto-feedback (C3 1.5.0) | `cd71c66` | Verified on the real `tools/list`, not only by test |
| 8 | **F23** doc (acceptance before code) + C2 1.2.0 | `d38b499` | Decision mode on `PreToolUse`, opt-in |
| 9 | **F22** applets-lite doc | `9a8dbd6` | Queue item 10: F20 merged, doc delivered |
| 10 | **F23** — test panel + commit gate | `b713e96` | The agent **measured and knocked down a premise of my spec** (below) |
| 11 | `needs_you(tests)` (C4 1.4.0) + shim answering `PreToolUse` | `b713e96` | Closes the blocker F23 rightly refused to improvise around |
| 12 | **F13** — parking | `1b9e836`, `dc37d88` | M4 gate measured with a real clock (section 6) |
| 13 | `session.keepHot` (C1 1.11.0) | `dc37d88` | Operator veto over the policy; verified over real WS |
| 14 | **F18** — named layouts | `7bb42a8`, `938411f` | `ui_layout_suggest` stopped answering "not yet enabled" |
| 15 | `layout.apply` (C1 1.12.0) | `938411f` | Real probe: the tool returns `applied:true` and the message reaches the client |
| 16 | **Fix to a gate of mine**: `workspace` layout restored on boot | `ed9888a` | See section 3, item 5 |

Contracts I bumped tonight: **C1 1.9.0→1.12.0**, **C2 1.1.0→1.2.0**,
**C3 1.4.0→1.5.0**, **C4 1.2.0→1.4.0**, **C5 1.2.0→1.3.0**.

## 2. Measurements

### Risk no. 1 — does the skill fire on real work?

Implicit work prompt (convert `src/` from CJS to ESM), **without mentioning the augdeck**, in
interactive `claude` inside a daemon PTY. 3 runs per condition.

| Condition | `goal` set | Panel created | `usedUi` |
|---|---|---|---|
| Baseline (single skill) | 1/3 | 1/3 | **1/3** |
| Skill family (`augdeck` + siblings) | 2/3 | 1/3 | **2/3** |
| C2 1.1.0 — mechanical reminder | 3/3 | 1/3 | **3/3** |
| **Re-measured on the night's final code** | **3/3** | **1/3** | **3/3** |

The nuance matters more than the number: the reminder **guarantees engagement, not the task board**.
`goal` went to 3/3 and stayed there; panel creation did not move from 1/3 in any of the four
conditions. Whoever wants a panel in every session has to attack that separately — the reminder has
already given what it had to give.

Artifacts: `scratchpad/runs/*.jsonl` (earlier conditions) and three new runs against the
final `main`, with `claudeSessionId` bound in all of them.

### Hook response chain after the refactor

Item 5 touched the file that answers the hooks, so I re-verified item 1 against the real
daemon: `UserPromptSubmit` returns the `additionalContext`; `Stop` returns `{}`; an unknown sid
returns `{}`; and once the session sets `goal`, it stops being reminded. All four check out.

### Schema the model actually receives

Real `tools/list` of `ui_panel_upsert`: 9 kinds in the enum
(`markdown…progress, stack, other, html`), 8 `content` arms with an example in each, and
`actions[]` without the "not yet enabled" mark. Checked because **it has bitten me before**: a discriminated
union at the top of the input emits `{"type":"object","properties":{}}` in this SDK, and the suite
passed green while the model received no parameters at all.

## 3. Blockers found and how they were closed

1. **`actions[]` accepted and silently discarded** (found by F20, which rightly stopped).
   C3 1.1.0 declared the field in the tool input, but neither C1's `Panel` nor C5's table
   had anywhere to carry it. Closed with C1 1.10.0 + C5 1.3.0 + pass-through in `tools.ts` + daemon
   index + render in `PanelHost`.
2. **Migration numbering reserved and vacant** (found by F24). `migrate()` rejects a version
   gap, so the 002 reserved for F19 would block F24's 003. I reallocated: 002 = panel
   actions, 003 = feedback, F19 takes the next free one when it exists.
3. **Optional `data` in the `other` kind** — found while coding, not by spec. That union arm
   matched **any** object and silently weakened validation of every other kind
   (the invalid `mermaid` fixture started being accepted). `data` became required because of that.
4. **The F23 spec was wrong about the payload, and the measurement won.** I wrote in the doc that
   green/red would come out of `PostToolUse`. The agent measured on a real `claude`: a `Bash` that exits
   non-zero **emits no `PostToolUse` at all** — it emits only `PostToolUseFailure`, with the
   error in a top-level `error` field (`"Exit code 1\n--- FAIL: ..."`). The captured sequence was
   `PreToolUse, PostToolUse, PreToolUse, PostToolUseFailure, Stop`. It implemented what the
   payload allows and documented it in `docs/notes/f23-hook-payload.md`. That is exactly why
   acceptance 1 required measuring before coding.
5. **A gate of mine was wrong.** F18 pointed out that the `workspace` layout is persisted and **never
   restored**: `hello.layouts` reaches the store and nobody reads it. I confirmed — `useLayoutPersistence`
   only saves, and the `DEFAULT_UI_FLAGS` are all collapsed. In other words, what I recorded in M3 as
   "expanded layout came back" **could not have come from restoration**. Fixed (`ed9888a`, 4
   tests), restoring only the flags: replaying the serialized dockview would remount the terminal, which
   C6 forbids.
6. **Migration name with `_`** — the loader's regex only accepts `[a-z0-9-]`, so
   `002_panel_actions.sql` was silently ignored and the test broke with "no such column".
   Renamed, and the version test now derives from `loadMigrations()` instead of being hard-coded.

## 4. Pending items (none of this is done)

- **F17 (iframes/html)** was not touched — it is the only phase 4 feature left out. The `html` kind still answers
  `isError "not yet enabled"`, and therefore the M4 gate's iframe item **cannot be validated**.
- **A rehydrated panel loses its actions in the daemon index** (F20). `PanelActionIndex` is
  fed by published `panel.upsert`, and persistence rehydrates without republishing: after a
  restart, clicking an action on an old panel does not find the `Action`. The clean fix is a
  `currentPanelStore()` seam — I did not invent a contract for convenience.
- **`runners/streams.ts` duplicates ~150 lines of `bus/pty-stream.ts`** because `BusLike` does not
  expose viewer registration.
- **F24**: `homePaths` does not know `feedback-sink/`; `feedback.branch` is an additive field outside the
  doc; the sink clone is not shallow; `version: 1` in the report is the agent's field, to be confirmed against
  the aggregator's schema.
- **Watchdog**: the chip only offers the jump to the session. Killing the tool requires a return path that
  nobody specified.
- **F13/F18 without the UI part**: manual park via context menu, unpark via the palette and the
  `keepHot` toggle on the tab. The C1 message exists now (`session.keepHot`), the button does not.
- **The test gate's `warn` is identical to `off` today** — what `warn` would add was the chip,
  which only came into existence later, when I closed `needs_you(tests)`. Worth reconciling.
- **Backlog not started**: `image` kind, model/effort badge per tab, F21 timeline (doc),
  activity feed search, `plan-queue` applet.

## 5. Morning smoke checklist (only what requires a human eye)

Run `pnpm dev` and check, in order:

1. **Progress chip on the collapsed rail.** Ask for a countable task ("migrate the N files").
   Collapse the bottom dock: the rail should show the count. Expand: the bar animates, it does not jump.
2. **Row of actions in the footer.** Ask for a panel with a button. The tooltip must show the
   **exact text/command** — if it shows a paraphrase, it is a consent bug, not a UX one.
3. **`target:"shell"` action** triggers a confirm before running, and the runner opens in a tab
   visually distinct from the session tabs.
4. **`other` kind.** Ask for a panel of data that fits no kind. Check that it renders
   legibly and that **one** feedback line appears in the activity feed (repeating the same shape must not
   produce a second one).
5. **Fleet grouped by cwd**, with 3+ sessions in the same directory.
6. **Watchdog**: run a `sleep 700` in a session and wait 10min. The chip "Bash for 10min" appears;
   when it finishes, it goes away on its own.
7. **Simultaneous UX** (the scenario no test covers): taskbar with a pending `ask` + a
   mirrored permission + the watchdog chip at the same time. Can you navigate with the keyboard only?
8. **Parking with your own timings.** The default is conservative; if you want to feel it, put
   `{"parking":{"idleMinutes":5}}` in `~/.augdeck/config.json` and leave a session aside. The
   return has to be instant and the conversation has to continue.
9. **Named layout**: `leader+l`, switch to `review`, and check that the terminal did **not** blink
   or lose its scrollback.
10. **Skill on your own real work**, not in a sandbox: open a session in your real project and
   see whether the panel appears without you asking. It is the metric that stayed at 1/3 and the one that matters most.

## 6. M4 gate — result

Real Chrome (headless, 3D off) + real daemon + real `claude` 2.1.220. Script in
`scratchpad/e2e/m4.mjs`, screenshot in `scratchpad/m4-final.png`.

| M4 item | State | Evidence |
|---|---|---|
| Idle session parks by policy | ✅ | `idleMinutes:1` → parked in **120.1s** (1min of idleness + one 60s parker tick), `claudeProcs` 5→4 |
| `claudeSessionId` survives the park | ✅ | `2dae518f-…` identical before and after — the expensive failure mode |
| Resume on focus <5s | ✅ | **255ms**, `parked` → `starting` |
| Resources panel with plausible RSS | ✅ | 4 rows: 754.1 MB / 5 procs, 655.1 MB / 4, 457.7 MB / 4 · `procCount>1` confirms the tree includes the stdio MCPs |
| Layouts switch without breaking the terminal | ✅ | The `terminal-surface` node is **the same object** before and after the switch (mark in the dataset). The terminal text changes — it is the TUI reflowing on resize, and the screenshot shows the conversation intact |
| `html` panel in a sandboxed iframe | ❌ **not validated** | F17 was not implemented; the kind is still `not yet enabled` |
| Skill in F15's 3 scenarios | ⚠️ partial | Measured as a firing rate (section 2), not as the doc's 3 named scenarios |
| **Night extra**: footer actions | ✅ | Row rendered, and the tooltip shows the exact text: `types into the composer: hello` |
| **Night extra**: `other` kind | ✅ | Rendered `Cov · pct 91 · files[0] a.ts` from free-form JSON |

**Verdict: M4 passes on what went in, and stays explicitly incomplete on the iframe item.**
Calling M4 "closed" would be a lie: all of F17 is missing.

Two honest caveats about the method:
1. The shortcut I used to open Resources (`leader+r`) landed on **tab rename** — the panel
   I read was visible because the `review` layout already brings it. I did not validate the binding.
2. `screenSurvivedLayout: false` in the script output **is not a failure**: comparing TUI text
   after a resize compares reflow. What proves the requirement is the node identity.
