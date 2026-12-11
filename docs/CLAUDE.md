# docs/

Specs, in English. Code, identifiers and commits stay English (root CLAUDE.md).

- `contracts/` is **law**, and only the orchestrator edits it. Code that needs a different shape
  **stops and reports** — a contract is never renegotiated inside an implementation.
- Every contract carries a version in its header and a changelog entry per behavior change. A test
  pins those headers to the versions compiled into the daemon: bumping one side alone fails the
  suite, on purpose.
- `STATUS.md` is the source of truth about what is done, decided and deviated. Read it before
  claiming any state; append to it when a decision outlives the session that made it.
- `features/FXX-*.md` = one feature, its ownership boundaries, its contracts and its acceptance
  criteria. `proposals/PXX-*.md` = an idea before numbering/phase exist; the orchestrator decides
  both. `notes/` = evidence from live runs.
- Acceptance criteria must be exercisable, and a criterion that a test cannot honestly prove says so
  and names the human check. Measurement traps get written down, never smoothed over — a green test
  that proves nothing is the expensive failure here.
