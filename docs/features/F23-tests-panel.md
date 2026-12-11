# F23 — Ambient tests panel + commit gate

> **Removed in the pre-publication cut** (C1 3.0.0, C2 2.0.0, C4 3.0.0): the test panel, `needs_you(tests)`, `session.dismiss`, the `AUGDECK_TEST_GATE` gate and the decision mode on `PreToolUse` are gone.

Phase: 4 · Depends on: F06 (ingest), F07 (needs_you), F10 (renderer) · Parallel with: F13, F17, F18
Contracts: C2 (runner matcher, decision mode on `PreToolUse`), C4 (needs_you source), C1 (`panel.upsert`) · Ownership: `packages/daemon/src/tests/**`

## Goal

The operator should not need to ask "did you run the tests?". The daemon already sees every `Bash` the
session executes: it can keep a `tests` panel **free in tokens** with the last run, whether it
passed and how long ago — and, optionally, prevent a commit that has no green run after the
last edit.

Zero token cost is the point: it works even when the skill does not fire and the model never calls
a augdeck tool.

## Spec

### Detection (ambient, no tokens)

- `PostToolUse` with `tool_name: "Bash"` → match the `command` against the runners table:
  `vitest`, `jest`, `pytest`, `go test`, `cargo test`, `mocha`, `rspec`, `phpunit`,
  `dotnet test`, `gradle test`, `mvn test`, and `pnpm|npm|yarn|bun ... test`.
- Match by **command token**, not by substring: `grep vitest` is not a test run, nor is
  `echo "pytest"`. Split into segments by `&&`, `||`, `;` and `|` and look at the first token of
  each segment (plus the second when the first is a package runner).
- **Green/red does not come from the exit code.** The Bash `PostToolUse` payload does not carry a
  status; it carries `stdout`/`stderr`. The decision order is: (1) it came as `PostToolUseFailure`
  → red; (2) otherwise, match the runner's summary in the output (`N failed`, `FAIL`, `panic:`,
  `test result: FAILED`) → red; (3) match a success summary (`N passed`, `ok`,
  `test result: ok`) → green; (4) nothing matched → `unknown` (the panel shows "?" and the gate treats it
  as *not* green). Acceptance 1 requires capturing the real payload before implementing the table.
- Keep per session: `{ command, at, status: pass|fail|unknown, durationMs?, summary? }` —
  only the last run, plus a counter of consecutive red runs.

### `tests` panel

- `panel_id: "tests"`, kind `stack`, placement `context`, ambient (does not count as a panel
  curated by the model, same rule as the `todos` mirror).
- Content: a `text` with the state glyph + command, a `hint` with "N min ago", and — when
  red — an `action` `rerun` (target `shell`, the same command) reusing F20's runner.
- Disappears if the session has never run a test. Does not blink, does not steal focus.

### `needs_you` chip (commit without green)

- Track per session the moment of the last `Edit`/`Write`/`NotebookEdit` (`lastEditAt`) and that of the
  last green run (`lastGreenAt`).
- `PreToolUse` with `Bash` matching `git commit` or `git push`: if
  `lastEditAt > (lastGreenAt ?? 0)`, publish `needs_you` with the new source `tests`, text
  "commit without a green run since the last edit".
- The chip is **informative by default**. It clears on the next green run or when the operator dismisses it.

### Hard gate (opt-in, off by default)

- Config `AUGDECK_TEST_GATE=block|warn|off` (default `off`).
- In `block`, the same `PreToolUse` responds
  `{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
  permissionDecisionReason: "..." } }`.
- **This requires bumping C2 to 1.2.0**: today the contract says verbatim "never return decision
  JSON in v1". The bump is the orchestrator's, and it comes with the restriction: decision mode only on
  `PreToolUse`, only with the gate on, with the same 2s cap and the same silent failure — daemon
  down **never** blocks a commit. Without a bumped contract, the agent stops and reports.
- The returned reason states the exact command that was not run, not a generic scolding.

## Acceptance

1. **Payload measured before the table.** Run a failing test and a passing one in a real session
   and record in `docs/notes/` which field of `PostToolUse`/`PostToolUseFailure` carries the
   failure. The summaries table is written from that capture, not from assumption.
2. Matcher unit with fixtures: `pnpm -w test` matches; `grep -rn vitest src/` does not match;
   `pnpm build && pytest -q` matches on the second segment; `echo "go test"` does not match.
3. The session runs `pnpm -w test` green → the `tests` panel appears with a green glyph and the command; runs it
   again red → the same panel turns red and gains the `rerun` button.
4. `rerun` opens an F20 runner with the command identical to the one that ran (the tooltip shows the exact
   text, C3).
5. Edit a file → `git commit` → the `needs_you(tests)` chip appears. Run a green test → the chip
   goes away on its own.
6. Run a green test → edit nothing → `git commit`: **no** chip (it cannot become a tax).
7. With `AUGDECK_TEST_GATE=block`: the commit is denied and the reason names the command. Killing the
   daemon and repeating, the commit goes through normally — the silent failure applies to the gate too.
8. Closed panel / session without tests: zero new messages on the bus (the cost is that of the ingest that
   already exists).

## Out of scope

- Parsing test counts per file, coverage, or history beyond the last run: it is an ambient
  panel, not a CI dashboard.
- Running tests on its own (auto-run in watch). The daemon observes; whoever decides to run is the session or the
  operator via the button.
