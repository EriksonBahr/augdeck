# F39 — review comments on a diff panel, sent to the session

Phase: 6 · Effort: M · Depends on: F37 (diff panel), F38 (expanded panel)
Contracts: C1 3.2.0 (`review.save`, `review.send`, `review.send.ok`, "Review") · C3 4.2.0 (`comments`,
`review`, REVIEWING lines) · C6 4.2.0 (review comments on a diff) · **No storage change**: the review
lives in the panel's content
Ownership: `packages/daemon/src/review/**`, `packages/daemon/src/mcp/{panels,tools,instructions,index}.ts`,
`packages/daemon/src/git-diff/index.ts`, `packages/daemon/src/server.ts` (one line),
`packages/daemon/src/feedback/origin.ts` (pins), `packages/shared/**`,
`packages/ui/src/panels/kinds/diff/**`, `packages/ui/src/state/**`,
`plugin/skills/augdeck-panels/SKILL.md`, `e2e/**`
Replaces: proposal P04 (code comparator), second step

## Goal

- Reviewing an agent's change meant reading the diff in AugDeck, then typing the findings back into
  the terminal by hand, line references included.
- Target: the agent's findings sit under their lines; the operator dismisses some, adds their own
  and sends what is left to the session as one message that starts one turn.

## Scope of the work

### 1. Shared

- `diffCommentSchema`, `reviewDraftSchema`, `diffReviewSchema`; both diff arms take `comments?`
  (unique ids, up to 200) and `review?`. `review.save`, `review.send`, `review.send.ok` in C1.
- Golden fixtures: `review.save.json`, `review.send.json`, `review.send.ok.json`; `panel.upsert.json`
  gains valid and invalid review cases.

### 2. Daemon: `review/` (one module)

| Export | Job |
|---|---|
| `composeReview(title, content)` | pure: what is sent, in file order then line, agent before operator, numbered, `(old)`, the two closing lines, control characters removed |
| `keepReview(stored, next)` | an upsert without `review` keeps the stored one |
| `attachReview(ctx, panels)` | registrar: `review.save`, `review.send` on the bus |

- `review.save` → `panels.upsert` with `drafts` and `dismissed` replaced, `sent` kept, `updatedAt` kept.
- `review.send` → checks in C1 order; then one PTY write: `ESC[200~` + message + `ESC[201~` + `CR`;
  ids join `sent` (pruned to ids still present); `review.send.ok` to the asker only.
- `PanelStore.upsert` calls `keepReview`, so the agent's upserts and `git.diff` both keep it.
  `registerMcpRoutes` returns its `PanelStore`; `attachGitDiff` upserts through it.
- MCP: `ui_panel_upsert` takes `comments`, refuses a `content.review`; instructions end with the
  C3 4.2.0 REVIEWING lines (pinned by a test, within the 2 KB cap).

### 3. Viewer (`panels/kinds/diff/`)

| File | Holds |
|---|---|
| `review.ts` | pure: notes from `comments` and `review`, counts, notes per file row, notes per drawn line |
| `lines.ts` | DOM: index diff2html's rows by side and line, read a clicked line number, keep slot rows under lines |
| `NoteCard.tsx` | one comment: who, severity, `pending`/`sent`, Dismiss/Restore or Delete |
| `CommentBox.tsx` | the box under a line: Comment, Cancel, Escape |
| `ReviewBar.tsx` | `N yours, M from Claude`, the refusal, **Send K to session** |
| `FileBody.tsx` | still the one place lines are drawn; notes go into slot rows by portal |
| `index.tsx` | wiring: notes, per-file counts, "Not in this diff", the bar |

- Comments never re-render diff2html: the HTML string depends on the file and layout only; notes
  live in `<tr>` slots inserted after a line's row and filled by React portals.
- Side by side is drawn with diff2html `wrapLines`, one 4-column table, so a slot spans both columns.
- Store: `saveReview` sends `review.save`; `sendReview` sends `review.send` with a `reqId` and keeps
  its answer in `reviewSends` (pending, ok, refused); a refusal is said beside Send, not in `lastError`.
- Not optimistic: Dismiss, Restore, Comment and Delete show once the daemon's `panel.upsert` arrives.

## Out of scope

Posting to a code host; threads or replies; editing a draft; comments on a range of lines; a
review across panels; the 200-draft limit said in the UI.

## Acceptance

| # | Criterion | Proven by |
|---|---|---|
| 1 | The C1 messages and C3 shapes validate; duplicate ids, empty body, bad severity and a review without `sent` are refused | `fixtures.test.ts`, `protocol.test.ts` |
| 2 | The message: file order (both diff shapes), then line, agent first; `(old)`; numbering; indented continuation lines | `review.test.ts` |
| 3 | The closing line differs for `source.kind: "git"`; dismissed and sent items are left out; control characters but newline and tab removed | `review.test.ts` |
| 4 | `review.save` replaces drafts and dismissed, keeps `sent` and the panel's age; a missing or non-diff panel is `unknown_panel` | `review.test.ts` |
| 5 | An agent upsert and a `git.diff` refresh keep the stored review | `review.test.ts`, `mcp.test.ts`, `git-diff.test.ts` |
| 6 | `review.send`: one write ending `ESC[201~` + `CR`, the panel upserted before `review.send.ok`, which only the asker gets | `review.test.ts` |
| 7 | `unknown_panel`, `nothing_to_send`, `session_not_running` (no process, or parked while it exits) carry the `reqId`, write nothing and mark nothing | `review.test.ts` |
| 8 | The MCP tool takes `comments` on both shapes and refuses `review`; the instructions text is exact | `mcp.test.ts` |
| 9 | Comments under their lines in both layouts; side by side spans both columns; a file's count shows without opening it | `review.test.tsx`, `review-model.test.ts` |
| 10 | Line number → box → draft `pending` → Delete; old side; Escape closes the box, not the expanded panel | `review.test.tsx` |
| 11 | Dismiss/Restore; Send K with the right K; pending, `sent` tags; a refusal beside Send | `review.test.tsx` |
| 12 | Comment changes and keystrokes keep the same diff2html table node | `review.test.tsx` |
| 13 | Off-diff lines at the end of their file; off-diff files under "Not in this diff" | `review.test.tsx` |
| 14 | A 2000-line file with 50 comments within the panel budget | `perf.test.tsx` |
| 15 | The real `claude` receives the kept comments and the operator's as one message and takes one turn | e2e `@diff` |
| 16 | Drafts on the git diff survive `leader g` and a page reload | e2e `@diff` |
| 17 | Send to a parked session is refused and keeps the drafts | e2e `@diff` |
| 18 | The daemon pins C1 3.2.0, C3 4.2.0, C6 4.2.0 | `feedback.test.ts` (contract headers) |

## Recorded traps

- **One write**: on Claude Code 2.1.346, a bracketed paste and `CR` in one PTY write, two writes, or
  the `CR` 30 ms or 150 ms later all gave one user message with the whole body and a reply (9 of 9
  conclusive trials, `--model haiku`). The transcript records it as `<pasted_content>`.
- **Text already in the composer** is submitted with the paste: the review is appended to it.
- **"Not running" is not `has(sid)`**: an exited session keeps its PTY entry (and screen) until
  disposed; parking sets `parked` and only then gives the process up to 5 s to exit. A write in
  either window is lost. `session_not_running` = no session, state `parked` or `dead`, or no pid.
- **A process that dies after the write** still has its items marked `sent`.
- **`updatedAt`**: a save or send keeps the panel's age; the age is the agent's or `git.diff`'s.
- **`dangerouslySetInnerHTML`** resets the DOM only when its string changes: slots survive every
  render that keeps the file and layout, and are re-created after one that changes them.
- **Escape in the box**: the expanded panel (F38) closes on an Escape nothing else took, so the box
  marks its Escape as taken (`preventDefault`). Portal events bubble through the React tree, not
  the DOM: a handler on a diff2html element never sees them.
- **Draft ids** use time and `Math.random`: `crypto.randomUUID` is missing on a non-secure origin
  (the remote listener).
