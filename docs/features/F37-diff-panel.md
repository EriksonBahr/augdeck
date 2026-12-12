# F37 — diff panel: the session folder's changes, on demand

Phase: 6 · Effort: M · Depends on: F10 (panels), F31 (app runtime), F38 (expanded panel)
Contracts: C1 3.1.0 (`git.diff`, `git.diff.ok`) · C3 4.1.0 (per-file diff fields, `source`, reserved id) ·
C6 4.1.0 (`leader g`, Diff panel) · **No storage change**: the panel is an ordinary `panel.upsert`
Ownership: `packages/daemon/src/git/**`, `packages/daemon/src/git-diff/**`,
`packages/daemon/src/platform/index.ts` (`runPiped`), `packages/daemon/src/server.ts` (one line),
`packages/daemon/src/mcp/{tools,instructions}.ts`, `packages/daemon/src/feedback/origin.ts` (pins),
`packages/shared/**`, `packages/ui/src/panels/kinds/diff/**`,
`packages/ui/src/panels/{PanelHost,GitDiffNotice,index}.tsx`, `packages/ui/src/panels/{usePanelActions,visible,time}.ts`,
`packages/ui/src/state/**`, `packages/ui/src/keys/**`, `plugin/skills/augdeck-panels/SKILL.md`, `e2e/**`
Replaces: proposal P04 (code comparator), first step

## Goal

- Reviewing what a session changed meant leaving AugDeck for a terminal `git diff` or an editor.
- An agent's `diff` panel drew every hunk of every file at once: a large change froze the dock.
- Target: one key shows the session folder's diff in the context dock, summary first, a file drawn
  only when opened; the agent's own diff panels get the same viewer.

## Scope of the work

### 1. Daemon: `git/` (one function)

- `readGitDiff({cwd, scope, full?})` → `{ok: true, content}` (C3 diff with `source`) or
  `{ok: false, code, msg}`. Running git, parsing, generated detection and limits are private.
- Git runs through `platform.runPiped`: no shell, `GIT_OPTIONAL_LOCKS=0`, `--no-ext-diff`,
  `--no-textconv`, `core.quotePath=false`, inherited `GIT_DIR`-family variables dropped; one 10 s
  deadline for the whole request; the process is killed past it.

| Step | Command |
|---|---|
| repository | `rev-parse --show-toplevel` (missing folder, no repository or no git → `not_a_repo`) |
| base, uncommitted | `HEAD`; with no commit yet, the empty tree |
| base, branch | merge base of `HEAD` and `origin/HEAD`, else `main`, else `master` (`no_base` when none, when `HEAD` has no commit, or when the histories are unrelated) |
| tracked | `diff-index -p -M <base> --`, streamed: plumbing never refreshes the index |
| untracked | `ls-files --others --exclude-standard -z`, read by the daemon (symlink → its target text; NUL in the first 8000 bytes → binary) |
| attributes | `check-attr -z --stdin linguist-generated diff` (`diff` unset → binary) |

- Limits in this order: binary and generated → counts, `omitted: true`, no text; text over 200 KB →
  omitted; once sent text reaches 1 MB, every later file omitted. `full` lifts only the generated
  rule. Files sorted by path; `oldPath` only on a rename; `source.base` only for `branch`.

### 2. Daemon: `git-diff/` (bus handler)

- `git.diff` → unknown sid: `error unknown_session`; else `readGitDiff` on the session's `cwd`.
- Refused → `error {code, msg, reqId}`, no panel change. Read → `panel.upsert` of `augdeck-diff`
  (title `Diff`, kind `diff`, placement `context`), then `git.diff.ok` to the asking client only.
- Requests for one session run one after another; a session closed meanwhile answers `unknown_session`.

### 3. MCP (`mcp/tools.ts`, `mcp/instructions.ts`)

- `ui_panel_upsert` takes the optional per-file fields; refuses `content.source` and the panel id
  `augdeck-diff` (also in `ui_app_upsert`). Instructions end with the C3 4.1.0 restraint lines.

### 4. Viewer (`panels/kinds/diff/`, one exported component `DiffPanel`)

| File | Holds |
|---|---|
| `model.ts` | pure: split a unified string per file, derive status and counts, fingerprint, generated grouping, totals, five squares, the 300-line cut |
| `Summary.tsx` | `N files +a −d`, `vs <base>`, `k of n viewed`; scope and refresh only for `source.kind: "git"` |
| `FileRow.tsx` | status letter, path with dimmed folder, counts, five squares, Viewed box |
| `FileBody.tsx` | the one place a file's lines are drawn: omitted reason, Show anyway, diff2html, the 300-line cut |
| `viewed.ts` | viewer-only marks per panel, keyed by path and fingerprint |

- Nothing below a row is rendered until it is opened; 200 rows first, then "Show N more files".
- Generated files sit under one row at the end, out of the totals and of `k of n viewed`.
- Expanded (F38) on a window ≥900 px: file list left, chosen file side by side; marking it viewed
  moves to the next unviewed. Narrower or in the dock: unified.

### 5. Shell, store and keys

- `leader g` and "Diff: uncommitted changes" / "Diff: branch changes" in the palette: active
  session, opens the context dock (leaves zen), sends `git.diff`.
- The store keeps one ask per session (`gitDiffs`): pending shows "Reading the diff…" when no diff
  panel is there yet; an `error` with that `reqId` shows "No diff: …" with Dismiss in the dock, not
  `lastError`. A new diff panel answering the ask becomes the dock's selected tab.
- Show anyway re-asks with the path added to `full`; later refreshes keep it.

## Out of scope

Expanding unchanged lines; syntax highlighting; review comments (next on this panel: `FileBody` is
the seam); staging, reverting or any git write; a watcher; diffs of other commits from the UI.

## Acceptance

| # | Criterion | Proven by |
|---|---|---|
| 1 | `git.diff`, `git.diff.ok` and the C3 4.1.0 diff shapes validate; an empty `files` only with `source` | `fixtures.test.ts`, `protocol.test.ts` |
| 2 | Uncommitted reads staged, unstaged, untracked, deleted, renamed and binary files against `HEAD`, sorted, ignored files left out | `git-diff.test.ts` |
| 3 | The index is never written (bytes, mtime, no `index.lock`), also with a stat-dirty file | `git-diff.test.ts` |
| 4 | Clean tree → no files with `source`; a subfolder diffs the whole repository; no commit yet → empty tree | `git-diff.test.ts` |
| 5 | Paths with spaces, tabs, quotes and non-ASCII survive; an untracked symlink reads as its target | `git-diff.test.ts` |
| 6 | Generated by name and by `linguist-generated` → omitted with counts; `full` sends it, a foreign path is ignored | `git-diff.test.ts` |
| 7 | Over 200 KB → omitted with counts; at 1 MB sent, the crossing file and every later one omitted | `git-diff.test.ts` |
| 8 | Branch: merge base with the default branch, preferring `origin/HEAD`, then `main`, then `master`; `no_base` without one | `git-diff.test.ts`; e2e `@diff` |
| 9 | `not_a_repo` for a plain folder, a missing folder and a missing git; git past the deadline is killed | `git-diff.test.ts`; e2e `@diff` |
| 10 | On the bus: upsert for every viewer, `git.diff.ok` to the asker alone, stored for a late hello; a refusal carries `reqId` and changes no panel | `git-diff.test.ts` |
| 11 | The MCP tool takes the optional fields and refuses `source` and `augdeck-diff` | `mcp.test.ts` |
| 12 | Summary first; a file's lines are rendered only once its row is opened | `diff.test.tsx`, `kinds.test.tsx`; e2e `@diff` |
| 13 | Generated files gathered under one row at the end, out of the totals; Show anyway only for a git diff, re-asking with `full` | `diff.test.tsx`, `diff-model.test.ts` |
| 14 | Viewed collapses the file, feeds `k of n viewed`, survives an identical refresh and is dropped when that file changes | `diff.test.tsx`; e2e `@diff` |
| 15 | Scope and refresh with age only for `source.kind: "git"`; both send `git.diff`; refresh waits while pending | `diff.test.tsx`; e2e `@diff` |
| 16 | A file over 300 lines opens at 300 with "Show N more lines" | `diff.test.tsx`, `perf.test.tsx` |
| 17 | Expanded at ≥900 px: list beside the chosen file, side by side; below 900 px: unified | `diff.test.tsx`; e2e `@diff` |
| 18 | `leader g` / palette open the dock and show the Diff panel; a refusal is said in the dock with no panel change | `diff.test.tsx`; e2e `@diff` |
| 19 | An agent's diff (`path` and `unified` only) gets the summary without scope or refresh | `diff.test.tsx`; e2e `@panels` |
| 20 | A 2000-line diff: mount, open, whole file and side by side each under the panel budget | `perf.test.tsx` |
| 21 | The daemon pins C1 3.1.0, C3 4.1.0, C6 4.1.0 | `feedback.test.ts` (contract headers) |

## Recorded traps

- **`git diff` writes the index**: the porcelain refreshes stat info and rewrites `.git/index` even
  with `GIT_OPTIONAL_LOCKS=0`; `diff-index` does not.
- **Quoted paths**: `core.quotePath=false` still C-quotes a tab, `"`, `\` or a control character;
  `---`/`+++` lines get a trailing tab when the path has a space. `git/patch.ts` reads both.
- **No `---`/`+++`**: mode-only changes and 100 % renames have only the `diff --git` header.
- **Untracked files are not in `diff-index`**: the daemon writes their patch itself, git's way
  (`@@ -0,0 +1,N @@`, `\ No newline at end of file`).
- **diff2html draws the hunk header as a code line**: the 300-line cut counts text lines.
- **Memory**: text kept while reading stops at 16 MB per request, and a file whose text was not kept
  comes out omitted. Only `linguist-generated` text (known after reading) can fill that before 1 MB
  is sent: over ~15 MB of it ahead in path order omits the files after it.
- **Wiring**: the handler is a registrar (`attachGitDiff`) called from `server.ts` beside
  `attachFeedback`, as the other features are.
