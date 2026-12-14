# F35 — Feedback reports become GitHub issues the operator files

Phase: 6 (publication) · Effort: M · Depends on: F24 (reporter, outbox), F33 (dialog and palette pattern)
Contracts: C1 2.7.0, C3 3.2.1, C5 2.5.0, C6 2.4.0 (see "Contract deltas")
Ownership: `packages/daemon/src/feedback/**`, `packages/shared/**`, `packages/ui/src/shell/**`,
`packages/ui/src/state/**`, `packages/ui/src/keys/actions.ts`, `packages/ui/src/App.tsx`,
`plugin/skills/augdeck-feedback/**`
Numbering/phase: the orchestrator's decision.

## Goal

F24 pushes each report to a git repository the operator configures. That works for one person with
push access and for nobody else. A published AugDeck needs the report to reach the project, and the
project's inbox is its issue tracker.

A report is written by the model inside somebody's private project, and an issue is public. So the
report does not leave the machine on its own: the app offers it, the operator opens it as a
**prefilled GitHub issue**, reads it on GitHub's own form and submits it there. No token, no `gh`,
no server of ours.

## Decisions

1. **Prefilled link, not the API.** GitHub's API creates no issue without a token. A link to
   `https://github.com/<repo>/issues/new?title=…&body=…` needs nothing and puts a human between the
   model's text and the public. Filing through the API with the operator's own token may come later
   as an opt-in; it is out of scope here.
2. **The git sink is removed**, not kept beside the link: `sync.ts`, the `feedback.repo` and
   `feedback.branch` config keys, the `feedback-sink` clone handling and the flush timers. One path
   out. A `feedback-sink` directory already on disk is left alone. Rows an earlier build marked
   `synced` stay as they are and are never offered.
3. **Opening is the end of the daemon's knowledge.** It cannot see whether the form was submitted,
   so the outcome is named `opened`, not `filed`.
4. **The public text is a subset of the stored report.** Stored `origin` keeps every field it has
   today. The issue body carries: kind, id, details, wanted shape, AugDeck version, Claude Code
   version, OS, arch and the contract versions. It never carries `host`, `repoBasename`, `cwdHash`,
   `sid` or `claudeSessionId`.

## Reports the operator asks for (C1 3.3.0, C3 4.3.0, C6 5.3.0)

- Problem: asked "open an issue for this", a session filed the report and it waited in the
  status line; the operator had to ask again to reach GitHub.
- `ui_feedback { open: true }`: stored as any report, and the daemon sends `feedback.open`.
- The focused viewer opens the prefilled issue in the system browser and resolves the report
  as `opened`, as the **Review on GitHub** button does. The viewer cannot see a refused tab:
  `window.open` with `noopener` answers `null` for a tab it did open.
- Decision 1 holds: a human reads and submits the form on GitHub.
- The skill and the tool description: set `open` only on the operator's request; never file
  through `gh` or a file in the working folder.

Acceptance:

1. `ui_feedback` with `open` → `feedback.upsert` then `feedback.open`, result `opening: true`.
2. The same id filed again with `open` → `feedback.open` again, no second `feedback.upsert`.
3. Without `open`, and with `feedback.issues: false`, no `feedback.open` and no `opening`.
4. A reconnecting viewer is not sent an earlier `feedback.open`.
5. Focused viewer: one `window.open` of `issueUrl` and one `feedback.resolve opened`.
   Unfocused viewer: neither.
6. Human check: in the desktop app, asking a session to open an issue about AugDeck opens the
   browser on the prefilled form.

## Scope

### Daemon

- A pure builder, `issueLinks(report, repo) → { issueUrl, searchUrl }`:
  - title: `[<kind>] <summary>`;
  - body, in this order: the details; `Wanted shape` as a fenced JSON block when present; an
    `Environment` list; a last line `Report id: <id>` and a sentence saying the text was written by
    the model in a session and reviewed by the operator before posting;
  - `searchUrl`: the same repository's issues searched for the id, so the operator can add to an
    existing issue instead of opening a twin;
  - **length**: the whole `issueUrl` stays at or under 4000 characters after encoding. What gives
    way, in order: the wanted shape, then the details, each cut with a visible `… (truncated)`.
    The title, the environment and the id line are never cut.
  - **why 4000**, measured against github.com on 2026-12-11 with dummy text, signed out: a link
    of 6951 characters answers `500` and one of 6851 still redirects to the login; but past
    roughly 4300 characters of percent-encoded text the redirect no longer carries the link, so
    whoever signs in at that moment lands without the form. 4000 keeps the text through a
    sign-in even when every character is encoded. Signed in was not measured.
- Repository: config `feedback.issues` in `config.json`. Absent → the project's own repository,
  `PROJECT_REPO` in `@augdeck/shared`. A string `"owner/name"` → that repository. `false` →
  reports stay in the outbox and are never offered. Anything else is treated as absent, with a
  warning in the log.
- Outbox statuses: `pending` → `opened` | `dismissed` (C5 2.5.0).
- C1 2.7.0: `hello.feedback`, `feedback.upsert`, `feedback.removed`, `feedback.resolve`.
  `hello.feedback` carries at most the 50 most recent pending reports, newest first. A report
  filed twice (same id) publishes nothing the second time.
- `ui_feedback` keeps its input and result. Its description gains one sentence: the report may
  become a public GitHub issue after the operator reviews it, so it names no project, path,
  person or customer (C3 3.2.1).
- Auto reports (`fileAuto`: fired by a panel of kind `other`, filed as `missing_component`) follow
  the same path. Their title reads `[missing_component] … [shape xxxxxxxx]`.

### UI

- The status line shows `N report(s) to file` as a button while there is at least one; nothing
  while there is none.
- "Feedback reports…" in the palette (no key of its own) and that button open a dialog listing the
  pending reports: kind, summary, age. Per report:
  - **Review on GitHub** opens `issueUrl` in the system browser (a new tab outside the desktop app)
    and sends `feedback.resolve { outcome: "opened" }`;
  - **Search existing** opens `searchUrl` and resolves nothing;
  - **Dismiss** sends `feedback.resolve { outcome: "dismissed" }`.
- Not optimistic: a row leaves the list on the daemon's `feedback.removed`.
- The dialog says once, above the list, that reports were written by the model and that nothing is
  sent until the operator submits the form on GitHub.

### Plugin skill

`plugin/skills/augdeck-feedback/SKILL.md` says where a report goes now, in one or two lines: to the
operator, who may publish it. No other change to when or how to report.

## Out of scope

Filing through the API; reading issues back; deduplicating against existing issues beyond the
search link; any change to what `ui_feedback` accepts; a maintainers' triage flow over issues
(the `.claude/skills/feedback-triage` skill read the git sink and is removed with it).

## Acceptance

1. Unit, builder: a report with details and a wanted shape yields an `issueUrl` whose decoded
   title is `[kind] summary` and whose decoded body contains the details, the shape, the versions
   and `Report id: <id>`; and contains **none** of the report's `host`, `repoBasename`, `cwdHash`,
   `sid`, `claudeSessionId` values (fixtures with recognisable values for each).
2. Unit, length: a report with 2000 characters of details and a wanted shape of 20 kB yields an
   `issueUrl` of at most 4000 characters, with the truncation marker in the shape; with multi-byte
   text (CJK, emoji) the limit still holds and no character is cut in half.
3. Unit, config: absent, `"owner/name"`, `false` and a malformed value each behave as specified.
4. Integration, daemon over a real WebSocket: a `ui_feedback` call makes every connected viewer
   receive `feedback.upsert`; a viewer connecting afterwards finds the report in `hello.feedback`;
   `feedback.resolve` with `opened` makes every viewer receive `feedback.removed`, the row reads
   `opened`, and a new `hello` no longer carries it. Same for `dismissed`. An unknown id answers
   `error unknown_feedback`.
5. Integration: with `feedback.issues: false`, a report is stored and no viewer hears about it.
6. A row with status `synced` written before this build is never offered and never changed.
7. No process is spawned for feedback any more: the suite has no test that needs `git` for it, and
   the daemon's feedback module does not import `child_process` except for the Claude Code
   version probe.
8. UI: with two pending reports the status line shows `2 reports to file`; with one, `1 report to
   file`; with none, nothing. The dialog lists both; "Review on GitHub" calls `window.open` with
   the report's `issueUrl` and sends `feedback.resolve opened`; "Dismiss" sends `dismissed`; the
   row disappears only when `feedback.removed` arrives.
9. **Human check, a test cannot prove it:** in the desktop app, "Review on GitHub" opens the
   system browser on a filled issue form of the configured repository; in a plain browser it opens
   a new tab.

## Contract deltas

- **C1 2.7.0** — `hello.feedback`, `feedback.upsert`, `feedback.removed`, `feedback.resolve`, the
  `FeedbackItem` shape, `error unknown_feedback`.
- **C3 3.2.1** — wording of `ui_feedback` only: where the report goes.
- **C5 2.5.0** — `feedback.status` values; `synced_at` is when the row left `pending`.
- **C6 2.4.0** — "Feedback reports…" in the palette and the count in the status line.
