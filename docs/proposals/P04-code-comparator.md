# P04 — Code comparator: reviewing what a session changed

> **Its first step is built as [F37](../features/F37-diff-panel.md)** (C1 3.1.0, C3 4.1.0, C6 4.1.0): the diff panel in the context dock, not an overlay.

Status: proposal (author: research session, 2026-12-11; decision/numbering/contracts: orchestrator)
Affects: C1 (new on-demand request/response pair), C2 (documents which payload fields are read; no shape change), C4/C5 (one or two session fields), C6 (one leader key, one overlay), plugin skill text (a stale line) · No C3 delta in the first step · Effort of the first step: M

Everything marked **verified** was read in this repository, measured on this machine, or read in a primary source on
2026-12-11 (URL given). Everything marked **inferred** or **estimate** is reasoning, not evidence.

## Recommendation

Build a **review overlay that opens on demand for one session**. It is not a dock and not ambient. The daemon runs
`git` in the session's real working directory and the overlay shows two scopes, "uncommitted" (working tree against
HEAD) and "since this tab started" (against the HEAD recorded when the session was created). A file list from
`--numstat` comes first and each file's diff is rendered lazily, behind a size gate. Files that Claude's own Edit/Write
calls touched are marked, from hook payloads the daemon already receives. It reuses `diff2html`, so the first step adds
no dependency. Do **not** create worktrees from AugDeck yet. The comparator follows whatever directory the session is
actually in, so a session that `claude -w` or `EnterWorktree` moved into a worktree gets the clean diff for free.

Before building anything, spend a week using Claude Code's own `/diff` pane inside AugDeck tabs (see "What already
exists"). It already offers this session / uncommitted / since branch split, per-turn views and an "ask" button, in
the terminal. If it covers the need, the right size for this feature is zero.

### Why this is not the git panel again

F11 was removed because "the dock only had information he did not read: git they see in the terminal" (C6 2.0.0,
STATUS "Bottom dock removed"). That panel was **ambient**: a watcher that kept a status list up to date all the time,
in a dock, whether anyone looked or not. The proposal differs in three ways that matter:

| | F11 git panel (removed) | Proposed comparator |
|---|---|---|
| When it exists | always, fs-watch + debounce per repo | only while the overlay is open; no watcher, no polling |
| Question it answers | "what is the state of this repo?" | "what did *this session* do, and is it right?" |
| Moment of use | none in particular | when a session stops and the operator is about to accept, commit or push its work |
| Output | nothing | step 2: comments that go back to Claude |

It **would** repeat the mistake if it grew a change counter in every fleet row, a live-updating list, or a dock that
stays open. Those are explicitly out (see "What stays out"). The honest risk is that the operator still reads
the diff in the terminal (`/diff`, `git diff`, his editor). Decision 1 below is the test for that.

### First step and later steps

| Step | What | Leaves out | Effort |
|---|---|---|---|
| 0 | Use the native `/diff` pane in AugDeck tabs for a week; fix the stale skill line now (see Fit) | everything else | S |
| 1 | **Review overlay, read-only.** Two scopes (uncommitted, since tab start). File list with status, +/−, binary/untracked flags, "touched by Claude" mark, "N other sessions in this checkout" warning. Per-file diff on click, `diff2html`, gate above ~2,000 changed lines or 1 MB with a "render anyway" button. Opened by a leader key and from the fleet context menu | comments, per-turn, worktree creation, accept/revert, comparing sessions, any ambient indicator | M |
| 2 | **Comments back to Claude.** Select lines, write a comment, collect them, send as one batch. Delivery: the daemon writes the batch to a file under the session's home dir and prefills one composer line pointing at it (the existing C3 3.2.0 `prefill` path). Probably a renderer switch for line selection (spike `@pierre/diffs` against `@codemirror/merge` on the 50k-line fixture first) | accept/reject per hunk | M |
| 3 | **Worktree option at tab creation**, after a live test of park/resume in worktrees. A checkbox in the new-tab modal; AugDeck runs `git worktree add` itself and makes the worktree the session's `cwd`; branch named from the tab name; removal offered only when clean, never forced | merging, PR creation (Claude does those when asked) | M–L |
| 4 | **Per-turn view** from `PostToolUse` Edit/Write payloads (`structuredPatch`), grouped between `UserPromptSubmit` and `Stop`. Best-effort, file tools only, like `/diff`'s own per-turn view | Bash-made changes per turn | M |

Not planned: accept/revert per hunk from the UI, and comparing two sessions. Reasons below.

## Decisions only the owner can make

1. **Do you look at diffs inside the app at all, or in your editor and the terminal?** Recommended answer: try
   `/diff` in a tab for a week (step 0). Build step 1 only if you catch yourself leaving AugDeck to review, or
   squinting at `/diff`'s width. If you never miss it, stop here.
2. **Is the comparator read-only, or does it talk back to Claude?** Recommended: read-only in step 1, comments in
   step 2, **never** direct file edits (accept/revert) from the UI. Reverting is a request to Claude ("revert this
   hunk"), so it stays inside Claude Code's permission system, the same reason panel shell actions were cut in C3
   4.0.0.
3. **Should AugDeck create a worktree per session?** Recommended: not by default and not in step 1. Make it an
   opt-in checkbox in step 3, after a live test. Sessions that only read, or short fixes, pay the worktree costs
   (dependency install, `.env`, ports) for nothing. Your own orchestration already uses one worktree per
   *implementation agent* (STATUS "Worktrees"); that is the case the checkbox serves.
4. **If AugDeck creates worktrees, whose conventions?** Recommended: Claude Code's. Directory `.claude/worktrees/<name>`
   in the repo, honouring `.worktreeinclude`, so a worktree made by AugDeck, by `claude -w` and by the Desktop app
   look the same and `claude -w <name>` can reopen it. Base: the repo's current HEAD (Claude Code's `worktree.baseRef:
   "head"`), because the operator picked that checkout on purpose. Claude Code's default, `fresh`, branches from the
   remote default branch instead.
5. **Who ends a worktree's life?** Recommended: Claude commits, pushes and opens the PR when asked. AugDeck only offers
   "remove worktree" when the tree is clean and the branch is merged or pushed. It never forces removal. A tab whose
   worktree has disappeared shows that state instead of failing silently.
6. **Ambient signal or none?** Recommended: none. No change counter in the fleet or tab strip. That is exactly the
   information you decided you did not read.
7. **Renderer budget for step 2.** Recommended: allow one lazily-loaded dependency of up to ~180 kB gzip (the size
   of `@pierre/diffs`), loaded only when the overlay opens, if the spike shows it holds 50k lines. Monaco is out
   (estimated 0.6–1 MB gzip, workers, and the pull towards a second IDE).

## What already exists

### In AugDeck (verified in the repository)

- **`diff` panel kind** (`packages/ui/src/panels/kinds/DiffPanel.tsx`). The model sends `{ unified }` or
  `{ files: [{ path, unified }] }` (C3). The component renders every file with `diff2html.html()` into one
  `dangerouslySetInnerHTML`, with a unified/side-by-side toggle. There is no virtualization, no lazy rendering and no
  size gate. STATUS lists it as a known gap: "Diff is not virtualized … A 10k-line diff would require a per-file/hunk
  truncation policy, which nobody specified". C3 keeps `diff` out of `stack` as "heavy and not virtualized". It is
  model-declared: it shows what Claude chose to send, not what is on disk.
- **Hooks.** `plugin/hooks/hooks.json` registers `PreToolUse`/`PostToolUse` **with no matcher**, so every tool call's
  full payload is already POSTed to the daemon. `hooks/events.ts` types only `session_id`, `transcript_path`, `cwd`,
  `hook_event_name`, `source` and `tool_name`, and passes the rest through. Reading `tool_input.file_path` needs no
  C2 shape change.
- **`platform/`** is the one seam that shells out (`execFile` via `promisify`, no shell). Git calls belong there or
  behind it (`daemon/src/CLAUDE.md`).
- **Session `cwd`** is fixed at `session.create` (C1) and stored in C4/C5. `claude` is spawned in it with
  `--resume`, `--plugin-dir` and, by default, `--dangerously-skip-permissions` (`pty/manager.ts`). No worktree logic
  exists anywhere. F27 already filters deleted directories out of the recent-cwd list, "half the list is deleted
  worktrees and scratchpads".
- **Operator → model path.** C3 3.2.0 `on_action: "prefill"` writes one line into the session's composer without
  submitting (`mcp/app-action.ts`; one line only, because a newline would submit). It survived the 4.0.0 cut.
- **Stale skill text.** `plugin/skills/augdeck-panels/SKILL.md` tells the model "Never build: a git panel … the
  augdeck renders git ambiently, and yours would be a stale duplicate". Since C6 2.0.0 AugDeck renders no git at
  all. The rule may still be right; its reason is false. Fix it whatever is decided here.

### In Claude Code 2.1.341+ (verified in the docs, 2026-12-11; the changelog's top entry is now 2.1.346)

- **`/diff` pane**, drawn by the built-in `cc-plugin-diff` mod. It is a side panel in the fullscreen renderer
  (2.1.287+, at least 110 columns) and a dialog in the classic one. It compares against HEAD; a key cycles
  "this session → uncommitted → since branch split". It has per-turn views T1, T2, … that "come from Claude's file
  edits rather than from git", so shell changes only show under Current. An **ask** button attaches a file's diff to
  the next prompt. There is no accept/reject/revert.
  <https://code.claude.com/docs/en/interactive-mode#diff-panel>,
  <https://code.claude.com/docs/en/plugins/mods/overview#mods-built-into-claude-code>.
  *Inferred:* this works inside an AugDeck tab, because the tab is the real TUI. Not tested live; the width
  condition matters when the context dock is open.
- **Desktop Code tab**: file-by-file diff before a PR, line comments (Cmd/Ctrl+Enter) that "Claude reads … and makes
  the requested changes", a Create PR button. <https://code.claude.com/docs/en/desktop#review-changes-with-diff-view>.
- **VS Code**: proposed edits as an editor diff with Accept/Reject per change. "Review Session Changes" shows a
  read-only diff of the session's edits and omits shell-only changes.
  <https://code.claude.com/docs/en/vs-code-guide#review-a-proposed-edit>,
  <https://code.claude.com/docs/en/vs-code-settings#commands-for-prompts-and-edits>.
- **Checkpoints / `/rewind`**: one checkpoint per prompt; only file-editing tools are tracked ("Bash … isn't
  tracked"); 100 checkpoints per session, swept after about 30 days; stored in `~/.claude/file-history/` with an
  undocumented format. The only programmatic interface is the Agent SDK's `rewindFiles()` (and a hidden
  `--rewind-files` CLI flag), which **rewinds**; nothing documented **reads** per-turn history. No hook fires on a
  checkpoint. <https://code.claude.com/docs/en/checkpointing.md>,
  <https://code.claude.com/docs/en/agent-sdk/file-checkpointing.md>. Under the repo's rule (anything read from
  Claude Code's private files is best-effort), this is not a data source.

## What "comparator" can mean

| Product | Serves | Data it needs | Cost | In this proposal |
|---|---|---|---|---|
| **A. Uncommitted vs HEAD** | "what is on disk now that isn't committed" | `git status --porcelain=v2`, `git diff --numstat HEAD`, per-file `git diff HEAD -- <path>`, untracked files read directly | low; ambiguous in a shared checkout | step 1 |
| **B. Everything since the session began** | "what did this session do, committed or not" | a base: the HEAD at tab creation (stored), or the merge-base with the branch it forked from in a worktree; `git diff <base>` | low once the base is stored; in a shared checkout it includes other sessions' commits | step 1 |
| **C. Last turn / per checkpoint** | "what did that last prompt do" | before/after per turn: hook `structuredPatch` (file tools only), or a git tree snapshot at `UserPromptSubmit` | medium; incomplete for Bash edits whichever source is used | step 4 |
| **D. Two sessions / worktrees / branches** | "which of two attempts is better" | two refs: `git diff A...B` | low in git, but only meaningful with worktrees; UI for two sides | not planned |
| **E. Review with comments back to Claude** | turns reading into an instruction | A or B, plus line anchors and a delivery path | medium; needs a renderer with line selection | step 2 |
| **F. Accept/revert per hunk or file** | undo a piece of the agent's work | A or C, plus file writes or `git apply -R` | medium to build; **high in risk**: writes outside Claude's permission system, races a working session, and Claude does not know the file changed | not planned; ask Claude, or use `/rewind` |

Why D is not planned: comparing two attempts is real but rare. It needs worktrees first (step 3), and `git diff`
between two branches can be sent by Claude today as a `diff` panel. Revisit if "fork tab" (update note, idea E) gets
built.

## Where the data can come from

### Git, run by the daemon in the session's directory (verified unless marked)

| Concern | Finding | Consequence for the design |
|---|---|---|
| Cost, small repo | This repo (414 tracked files): `git status --porcelain=v2 --branch` took 0.01 s (measured, M2) | negligible |
| Cost, large repo | `git status` warns when untracked enumeration "takes more than 2 seconds"; `core.untrackedCache` and `core.fsmonitor` make it scale "only [with] directories that have been modified" (<https://git-scm.com/docs/git-status>) | on demand only, 5 s timeout, "partial result" state; respect the repo's own fsmonitor/untracked-cache config rather than forcing them |
| Writes by a read | "`git status` will automatically refresh the index … the lock held during the write may conflict with other simultaneous processes"; scripts should use `git --no-optional-locks` (same page) | always `--no-optional-locks`, so the daemon never takes `index.lock` from under a working session |
| Untracked files | not in `git diff`. Claude Squad runs `git add -N .` first (<https://github.com/smtg-ai/claude-squad/blob/main/session/git/diff.go>), which **writes the index** | do not use `add -N`. List with `git ls-files --others --exclude-standard` and render each as a new-file diff (`git diff --no-index /dev/null <file>`), under the same size gate |
| Ignored files (`.env`, `node_modules`) | excluded by `--exclude-standard` | never shown, never read; that also keeps secrets out of the overlay |
| Binary files | `--numstat` prints `-` for added/removed | show "binary, N bytes changed", never the content |
| Very large files / lines | GitHub Desktop gates at ~4.4 MB or any line over 5,000 chars, hard limit 70 MB (<https://github.com/desktop/desktop/blob/development/app/src/lib/git/diff.ts>) | same idea: numstat first, gate per file, `maxBuffer` cap on `execFile` |
| Submodules | `git worktree remove` treats them as unclean (<https://git-scm.com/docs/git-worktree>); a diff shows them as a commit-id change | show one line per submodule (`--submodule=short`); no recursion |
| Not a git repo | `git rev-parse --show-toplevel` fails | polite empty state, as F11 specified |
| Several sessions in one checkout | git cannot attribute a change to a session; scope B even includes the other sessions' commits | (1) mark files touched by this session's Edit/Write calls; (2) tell the operator "3 other sessions are in this checkout" (the daemon knows every session's repo root); (3) worktrees remove the ambiguity (step 3) |
| Session moved directories | every hook payload carries `cwd` (C2), and `CwdChanged` reports `{old_cwd, new_cwd}` (<https://code.claude.com/docs/en/hooks#cwdchanged-output>) | run git in the **latest hook `cwd`**, not the creation `cwd`; that is how a session that entered a worktree by itself is followed |

### Claude Code hook payloads (verified in docs; one caveat)

- `PostToolUse` for **Write**: `tool_input {file_path, content}`, `tool_response {filePath, type: "create"}` (hooks
  page example). For **Edit**, the SDK types give `tool_input {file_path, old_string, new_string, replace_all}` and
  output `{filePath, originalFile, structuredPatch[…], userModified, gitDiff?, …}`; Write's output also carries
  `structuredPatch` and `originalFile`; an original over about 10 MB skips the diff.
  <https://code.claude.com/docs/en/hooks#posttooluse-input>, <https://code.claude.com/docs/en/agent-sdk/typescript#edit-2>.
  **Caveat (inferred):** that the hook's `tool_response` equals the SDK output type. The hooks page shows only the
  Write example, and says "the exact schema … depends on the tool".
- **MultiEdit** is called "legacy" (<https://code.claude.com/docs/en/permissions#path-rules-that-never-match>) and is
  absent from the tool reference. NotebookEdit carries `notebook_path`.
- `FileChanged {file_path, event}` fires from a watcher "no matter what changed the file", but only for literal file
  names the hook registers. It is not a general change feed (<https://code.claude.com/docs/en/hooks#filechanged>).
- What this gives cheaply: the **set of paths the session's file tools touched** (`file_path`), at no extra cost,
  since the payloads already arrive. What it does not give: changes made by Bash (`sed`, codegen, formatters, `git
  checkout`). So the mark is "touched by Claude's file tools", not "changed by this session".
- **A cost that exists today** (inferred from the payload shape, not measured): `originalFile` is the whole file, so
  every Edit already POSTs the full pre-edit file to the daemon. Step 4 would read it; nothing new is sent.

### Claude Code checkpoints and transcripts

Not a source. The format is undocumented, no read API exists, and the repo's rule (architecture decision 10,
`daemon/src/CLAUDE.md`) forbids a hard dependency. The SDK's `rewindFiles` needs an SDK or `-p` process, not the TUI
in the tab.

### The `diff` panel

It stays what it is: Claude's own curated view ("the change itself is the point", per the skill). The comparator is
the operator's independent view of the disk. They should share the renderer, so the gating fix in step 1 also fixes
the panel's unbounded render.

## Worktrees and how Claude works

### What Claude Code does natively (verified, <https://code.claude.com/docs/en/worktrees.md> unless noted)

- `claude -w [name]` creates `.claude/worktrees/<name>/` at the repo root on branch `worktree-<name>`. An omitted
  name is generated; an existing name is reopened; a PR number or URL creates `pr-<n>`.
- The base is `worktree.baseRef`: `"fresh"` (default, from `origin/HEAD`, fetched if older than 24 h) or `"head"`
  (local HEAD). A branch name is not accepted.
- On exit (interactive only): a clean unnamed worktree is removed; a named or dirty one prompts keep/remove;
  "gitignored files … you can lose them at exit"; `-p` runs never clean up.
- `.worktreeinclude` (gitignore syntax) copies matching **ignored** files such as `.env` into new worktrees. It is not
  processed when a `WorktreeCreate` hook replaces creation.
- `EnterWorktree` creates or enters a worktree mid-session; Claude uses it when asked to "work in a worktree", and
  background sessions call it before editing. `ExitWorktree {action: keep|remove}`
  (<https://code.claude.com/docs/en/tools-reference#enterworktree-tool-behavior>).
- `WorktreeCreate` / `WorktreeRemove` hooks can replace git's behaviour (an SVN example is documented). Claude Code
  never deletes a branch a hook created (<https://code.claude.com/docs/en/hooks.md>).
- Background sessions (`--bg`, agent view) isolate edits in a worktree by default (`worktree.bgIsolation`), commit
  without asking, and push, never to main (<https://code.claude.com/docs/en/agent-view.md>).
- Settings: `worktree.baseRef`, `bgIsolation`, `location`, `sparsePaths`, `symlinkDirectories`
  (<https://code.claude.com/docs/en/settings-reference.md>; only the index rows of the last two were read).

### The options for AugDeck

| Option | How | Gains | Costs / unknowns |
|---|---|---|---|
| **1. Leave it to the operator / Claude** (recommended for step 1) | nothing; the comparator follows the hook `cwd` | zero code; `claude -w` and `EnterWorktree` already work in a tab | the operator must remember; AugDeck's `Session.cwd` keeps the original path, so the tab name and fleet grouping by cwd show the main checkout |
| **2. Spawn `claude -w <name>`** | add the flag at spawn when the modal box is ticked | Claude Code owns naming, `.worktreeinclude` and the exit prompt | **unverified and risky:** parking kills the process, so the exit prompt never runs; `--resume` is scoped per project directory, and whether a resume from the main checkout finds a conversation that lived in the worktree is unknown; the base defaults to `origin/HEAD` |
| **3. AugDeck runs `git worktree add`** (recommended for step 3) | create `.claude/worktrees/<slug>` on branch `<prefix>/<slug>` from HEAD, apply `.worktreeinclude`, then create the session with that `cwd` | `cwd` is stable, so park/resume works the way it does today; the base is recorded at creation, so scope B is exact; same layout as Claude Code's | AugDeck reimplements `.worktreeinclude` (small); must never delete dirty work; needs a "worktree gone" state |

What a clean worktree buys the comparator: scope B becomes "this session's branch against its base", with no other
session's edits mixed in and no attribution guesswork. That is the main reason to do step 3 at all.

What it costs the operator (verified where cited, otherwise inferred from how the tools document it):

- **Dependencies**: a fresh worktree has no `node_modules`. Conductor puts installs in a setup script and advises
  against copying `node_modules` (<https://www.conductor.build/docs/concepts/git-worktrees>); Vibe Kanban warns that
  copying costs disk; Cursor's `.cursor/worktrees.json` runs `npm ci` (<https://docs.grok.com/build/agents-window/configuration/worktrees.md>).
  With pnpm the store is shared and an install is mostly links (inferred); with npm it is a full install per tree.
- **Ignored config** (`.env`, local certs): `.worktreeinclude` covers it; Conductor's default copies `.env*`.
- **Ports and databases**: two dev servers on the same port, or two branches migrating one local database. No tool
  solves this; they leave it to setup scripts (inferred from the docs read).
- **Same branch twice**: `git worktree add` refuses a branch already checked out elsewhere
  (<https://git-scm.com/docs/git-worktree>), so each session needs its own branch.
- **Removal**: "Only clean worktrees … can be removed" without `--force`; a manually deleted directory leaves admin
  files until `git worktree prune` (same page). Cursor's cleanup "does not read git status" and can remove uncommitted
  work, the failure mode to avoid.

### How the session learns to work that way

- **If AugDeck creates the worktree (option 3):** nothing needs teaching. The worktree is simply the session's
  directory. One line of `SessionStart` `additionalContext` (C2 1.1.0 reply mode, already used) could say "you are on
  branch X in a worktree based on Y; commit here", so Claude does not try to switch branches in a checkout it shares
  with nothing. Cheap, and optional.
- **If the operator wants Claude to choose:** that is native (`EnterWorktree`). A skill line would duplicate Claude
  Code's own tool description; not recommended.
- **A hook that forces it** (blocking Edit outside a worktree) exists natively for background sessions
  (`bgIsolation`). AugDeck should not invent its own.

### End of life

- **Commit, push, PR, merge**: Claude does these when asked, and background sessions already commit and push on their
  own. AugDeck adds nothing but a display of branch, ahead/behind and "pushed / not pushed" in the overlay header.
- **Removing the worktree**: offered in the overlay only when `git status` is clean and the branch is pushed or
  merged; runs `git worktree remove` without `--force`. Archiving a tab (F33) does not remove its worktree.
- **When the worktree is gone** (removed by `claude`, the operator, or a cleanup): the next `attach` or resume fails
  on a missing `cwd`. The tab must show "worktree removed; branch `<b>` still exists / was deleted" and offer
  "archive". The comparator can still show `<base>...<branch>` while the branch exists.

## How other tools do it (fetched 2026-12-11)

| Tool | Review surface | Worktree-based | What the operator can do from it | Diff renderer |
|---|---|---|---|---|
| Claude Code TUI `/diff` | side pane; this session / uncommitted / since branch split; per-turn T1…Tn from file edits | optional (`-w`); background sessions yes | "ask" (attach a file's diff to the prompt); no accept/revert | built-in mod |
| Claude Desktop Code tab | file-by-file diff | opt-in | line comments to Claude; Create PR | closed |
| VS Code extension | editor diff per proposed edit; "Review Session Changes" | no | accept/reject per change (up to 100) | VS Code |
| Conductor | Diff Viewer with file list and per-commit filter; per-turn via checkpoints kept in "a private Git ref" | yes, `~/conductor/workspaces/<repo>/<ws>`; `.worktreeinclude`, default `.env*`; setup scripts | line comments become composer attachments; revert file; PR; merge; archive | unverified (closed) |
| Vibe Kanban | Changes panel, unified or split, file tree | yes, in the temp dir; setup/cleanup scripts | line comments batched into the next message; rebase; PR | `@git-diff-view/react` and `@pierre/diffs` in deps; which renders is unverified |
| Claude Squad | diff tab in a TUI: `git diff <baseSHA>` after `git add -N .` | yes, `~/.claude-squad/worktrees/…` | commit+push, commit+pause; no comments | plain git text |
| opcode | checkpoint timeline with diffs | no; its own full-text snapshots of edited files | restore, fork | `diff` + `react-syntax-highlighter` |
| Nimbalyst | red/green per edit against a pre-edit snapshot; per-session File Edits sidebar | per session, on request | keep/revert per change; file-level staging; AI commits | `react-diff-view` and Monaco in deps |
| Cursor (docs now redirect to "Grok Build") | diff view; checkpoints; Agent Review against main | yes, `.cursor/worktrees.json` setup; max 25, cleanup ignores git status | reject changes; per-line keys unverified | closed |
| Zed | "Review Changes" multibuffer of agent edits; base = buffer when first tracked | no (not documented) | keep/reject per hunk; stage hunks in the git panel | native editor |
| Paradev | diff viewer with comments and edits | yes, per task | send selected lines as feedback; commit, push, PR, merge | `@pierre/diffs` + CodeMirror in deps |
| GitHub Desktop (non-agent baseline) | unified/split, expand context | n/a | line-level include/exclude, discard lines | own component, virtualized with `react-virtualized`; gates large diffs |

Sources: Claude Code pages cited above; <https://www.conductor.build/docs/reference/diff-viewer>,
<https://www.conductor.build/docs/reference/checkpoints>, <https://www.conductor.build/docs/concepts/workflow>;
<https://vibekanban.com/docs/workspaces/changes.md>, <https://vibekanban.com/docs/reviewing-code.md>,
<https://github.com/BloopAI/vibe-kanban/blob/main/packages/web-core/package.json>;
<https://github.com/smtg-ai/claude-squad/blob/main/session/git/worktree.go>;
<https://github.com/winfunc/opcode/blob/main/src-tauri/src/checkpoint/manager.rs>;
<https://nimbalyst.com/docs/file-management/file-edits-sidebar/>,
<https://github.com/nimbalyst/nimbalyst/blob/main/packages/electron/package.json>;
<https://docs.grok.com/build/agents-window/learn/reviewing-testing>; <https://zed.dev/docs/ai/agent-panel>,
<https://github.com/zed-industries/zed/blob/main/crates/action_log/src/action_log.rs>;
<https://github.com/ParadevAI/Paradev/blob/main/apps/desktop/package.json>;
<https://github.com/desktop/desktop/blob/development/app/src/ui/diff/side-by-side-diff.tsx>.

Patterns: a worktree per task is the norm among orchestrators, and "several agents in one checkout" is answered with
"don't". Line comments are batched into the next agent message. Per-hunk accept/reject appears only in editor-like
tools (Zed, Nimbalyst, VS Code), never in the orchestrators, which offer at most a file revert. Only GitHub Desktop
documents large-diff limits.

Not verified: Conductor's diff base, renderer and what archive does to the worktree; Vibe Kanban's diff base;
Cursor's per-line accept/reject and the reason for the docs redirect; Nimbalyst's worktree layout and which library
renders code diffs; Zed per-agent worktrees; large-diff handling in every agent tool; the Desktop Code tab's base
branch and per-hunk controls.

## Rendering options and their cost

### Measured: diff2html, as AugDeck uses it

`diff2html.html()` in Node 24 on an Apple M2, synthetic TypeScript-like diffs (20-line hunks, 7 removed + 7 added),
median of 3 runs. This measures **HTML string generation only**. Parsing and laying out the resulting DOM in Chromium
is not measured, and it is the larger cost.

| Diff | Input | HTML out (line-by-line / side-by-side) | Generation time |
|---|---|---|---|
| 5,000 lines, 1 file | 317 KiB | 2.1 / 2.4 MiB | 34 / 42 ms |
| 5,000 lines, 50 files | 313 KiB | 2.1 / 2.4 MiB | 25 / 23 ms |
| 50,000 lines, 1 file | 3.2 MiB | 21.2 / 24.0 MiB | 222 / 211 ms |
| 50,000 lines, 200 files | 2.9 MiB | 20.3 / 23.0 MiB | 210 / 212 ms |

Reading: at 5k lines diff2html is fine. At 50k it hands the DOM ~20 MiB of markup in one `innerHTML`. **Estimate:**
several seconds of main-thread work and hundreds of MB of DOM, during which the terminal tab also freezes (one
renderer process). The diff2html maintainer set aside the issue on many-file slowness, which blames DOM element
count (<https://github.com/rtfpessoa/diff2html/issues/434>). So per-file lazy rendering plus a gate is enough for step
1. Virtualization is needed only if one gated file is still too big, or for a continuous multi-file scroll.

The UMD bundle `diff2html.min.js` is 99.5 kB minified and 24.2 kB gzip (measured from `node_modules`); bundlephobia
reports 16.3 kB gzip for the ESM core. Syntax highlighting (`diff2html-ui` with highlight.js) is 337 kB gzip
(measured), so AugDeck does not use it today, and the comparator should not either.

### Alternatives (sizes from bundlephobia/npm, fetched 2026-12-11; large-diff behaviour mostly inferred)

| Library | gzip | 5k lines | 50k lines | Virtualized | Highlighting | Split + unified | Line comments | Licence / maintenance |
|---|---|---|---|---|---|---|---|---|
| diff2html 3.8.14 | 16–24 kB | fine (measured) | needs gating (measured + estimate) | no | optional, heavy | yes | no | MIT; npm release 2026-12-08 |
| `@pierre/diffs` 1.7.3 | 177 kB (Shiki core; grammars lazy) | fine (inferred) | field report: 17,431 lines / 88 files scrolled at ~28 fps (<https://github.com/pingdotgg/t3code/issues/42438>) | yes (`Virtualizer`, `CodeView`) | Shiki | yes | yes: `lineAnnotations`, line selection; also accept/reject utilities | Apache-2.0; 2026-12-08; used by Vibe Kanban, Paradev |
| `@codemirror/merge` 6.13.0 | 94.5 kB incl. CM view/state | fine (inferred) | renders by viewport; diff precision drops past `scanLimit` (docs) | yes (CM6 viewport) | Lezer | `MergeView` / `unifiedMergeView` | via block widgets (build it) | MIT; 2026-11-25; GitHub repo archived, moved off GitHub |
| `@git-diff-view/react` 0.1.8 | 338 kB (all of highlight.js; reducible) | usable (inferred) | no data; virtualization not documented | unclear | lowlight / Shiki | yes | yes: `renderWidgetLine` | MIT; 2026-10-15 |
| `react-diff-view` 3.3.3 | 23.3 kB + refractor | usable (inferred) | **documented:** a 2.2 MB, 375-file diff took ~26 s to render + 6.2 s to paint | no | Prism (refractor), worker possible | yes | yes: widgets | MIT; 2026-03-30 |
| `react-diff-viewer-continued` 4.4.0 | 51.4 kB | OK with `infiniteLoading` (inferred) | no numbers | yes (`infiniteLoading`) | bring your own | yes | weak | MIT; 2026-07-14 |
| Monaco diff editor 0.58.0 | **estimate** 0.6–1 MB (bundlephobia's 28.8 kB measures only the entry file) | fine | renders by viewport; the diff gives up past `maxComputationTime` 5 s | yes | Monarch | yes | yes: view zones | MIT; workers + CSP wiring under Vite/Electron; one editor instance per file |
| Terminal: `delta`, `difftastic`, `lazygit` in a PTY tab | 0 kB in the UI | fast (no published numbers) | pager-bound | n/a | yes (delta, difftastic) | delta has side-by-side | none; output never reaches Claude | MIT; all released in the last 2 months; the operator must install them |

Sources: <https://bundlephobia.com/api/size?package=@pierre/diffs> (and the same endpoint for each package),
<https://diffs.com/llms-full.txt>, <https://codemirror.net/docs/ref/#merge>, <https://github.com/otakustay/react-diff-view>,
<https://github.com/MrWangJustToDo/git-diff-view>, <https://github.com/Aeolun/react-diff-viewer-continued>,
<https://microsoft.github.io/monaco-editor/typedoc/interfaces/editor_editor_api.editor.IDiffEditorOptions.html>,
<https://github.com/suren-atoyan/monaco-react>, <https://github.com/dandavison/delta>, <https://difftastic.wilfred.me.uk/>.

Reading, for this codebase: the main UI chunk is already 378 kB gzip (STATUS, library upgrade). Whatever step 2 adds
must be a lazy chunk, like `mermaid`. `@pierre/diffs` is the only option built for this job: multi-file agent review,
virtualized, with annotations. It is also young (1.x), and its own docs say its worker pool made highlighted output
"1.5–4× later" in their benchmarks. `@codemirror/merge` is smaller and from a mature author, but it is an editor per
file and drifts towards "edit here", the second-IDE pull. Spike both on the 50k-line fixture in the Electron renderer
before choosing; do not choose from these tables.

## Fit with this codebase

### Contracts

| Contract | Step 1 | Later |
|---|---|---|
| **C1** | `review.files { reqId, sid, scope: "head" \| "start" }` → `review.files.ok { reqId, repoRoot \| null, branch \| null, base \| null, files: [{ path, status, added \| null, removed \| null, binary, untracked, touched }], sharedWith: number, partial: boolean }`. `review.file { reqId, sid, scope, path }` → `review.file.ok { reqId, path, unified, truncated, bytes }`. On demand, answered to the asking viewer only, never in `hello`, never broadcast: the `cwd.recent` pattern. Errors: `not_a_repo`, `unknown_path`, `git_timeout` | step 2: `review.send { sid, comments: [{ path, side, line, text }] }`; step 3: `worktree` fields in `session.create`, `worktree.remove { sid }` |
| **C2** | no shape change. A MINOR or doc note that the daemon reads `cwd` from every event and `tool_input.file_path` / `notebook_path` from `PostToolUse` of Edit, Write and NotebookEdit | step 4: reads `tool_response.structuredPatch` (best-effort, may be absent) |
| **C3** | none | none planned. Step 2 delivers through the composer, not a tool. An MCP pull tool (`ui_review_comments`) is the alternative if a file path in the composer proves awkward |
| **C4** | `Session.baseSha?` (HEAD at creation; absent outside git). The effective cwd and touched paths stay daemon-internal | step 3: `Session.worktree? { path, branch, base, gone? }` |
| **C5** | migration: `ALTER TABLE sessions ADD COLUMN base_sha TEXT`; `CREATE TABLE session_paths (sid, path, first_at, last_at, PRIMARY KEY (sid, path))` so the "touched" mark survives park and restart | step 3: worktree columns |
| **C6** | one leader key to open the overlay for the active session (`g` has been free since 2.0.0); a "Review changes" item in the fleet context menu (F30). The overlay covers the central pane and closes with `esc`; it never unmounts the TerminalHost (C6 layout rule) | — |

### Where the code would live (ownership as the docs set it)

- `packages/daemon/src/review/**`: the git runner (through `platform/`, which gains a small `runGit(cwd, args,
  { timeoutMs, maxBuffer })`), the porcelain/numstat parsers, the touched-paths observer (`observe` on hook events,
  no edit to `hooks/`), and the C1 handlers registered by a registrar, not by editing `server.ts`.
- `packages/ui/src/review/**`: the overlay. It reuses the `diff` kind's renderer, pulled into a shared component with
  per-file lazy rendering and the gate, which also bounds the `diff` panel.
- `packages/shared`: the zod schemas and golden fixtures for the new messages.
- `plugin/skills/augdeck-panels/SKILL.md`: the stale "renders git ambiently" sentence.

### Security

- The daemon is loopback-only and refuses foreign `Origin`/`Host` (C1 2.6.0). Serving file contents to the UI adds no
  new reader: anyone who can reach the socket can already type into a session that runs with permissions skipped.
- **Path handling**: `review.file.path` must be one of the paths the last `review.files.ok` returned for that sid and
  scope (an allowlist), never joined onto a directory by string. Refuse absolute paths and `..`. Pass paths to git
  after `--`. Use `execFile`, never a shell.
- **Git runs repo-controlled code**: `core.fsmonitor` hooks, `diff.external`, textconv and `filter.*` drivers (Git
  LFS, for example) come from the repo's config and attributes. Always pass `--no-ext-diff --no-textconv` and
  `--no-optional-locks`. Leave `core.fsmonitor` and filters to the repo: they run anyway when the operator or Claude
  types `git status` there, and disabling them would make large repos slow (inferred trade-off). Never pass a user
  string as a git option.
- **Untracked files can hold secrets** that `.gitignore` misses. They reach only the local UI. They must never enter
  logs, feedback reports (F24/F35 already redact and carry no paths) or a panel persisted to `state.db`.
- **Size**: `maxBuffer` on every call, a per-file byte cap, a 5 s timeout, binary detection from numstat. A 50k-line
  diff must degrade to "partial / render anyway", never to an out-of-memory daemon.

### What stays out, so this does not become a second IDE

No editing in the diff. No staging, committing, stashing or branch switching from the UI. No accept/revert of hunks.
No file tree of the whole repo. No blame, no history browser, no merge-conflict tool. No live watcher, no ambient
counters, no dock. No syntax highlighting in step 1. Each of these either exists in the operator's editor or belongs
to Claude, who already runs git.

### Against the owner's criteria

- **Performance**: zero cost while closed (no watcher, decision 14); one `git status` + `numstat` when opened; one
  file rendered at a time. The measured risk is diff2html on huge files, and the gate handles it.
- **Maintenance by agents from specs**: two C1 messages, one daemon directory, one UI directory, parsers testable
  with fixtures (the F11 spec already described a porcelain v2 parser with fixtures). Git's porcelain formats are
  stable by design, unlike Claude Code's private files.
- **Auto-update**: nothing native and no new binary; git is assumed present, as it is for Claude Code itself.
- **KISS**: step 1 is a read-only view and a stored SHA. Worktrees, comments and per-turn views are separate
  decisions with their own costs.

## Not verified

1. That `/diff` renders usefully inside an AugDeck tab: fullscreen renderer, the 110-column minimum with the context
   dock open, and that the mod is not disabled by how AugDeck spawns `claude`.
2. Park and resume of a session started with `claude -w`: whether `--resume` from the main checkout finds a
   conversation recorded under the worktree, and what happens to the worktree when the daemon kills the process.
3. That `PostToolUse`'s `tool_response` for Edit carries `structuredPatch`/`originalFile` as the SDK types say (the
   hooks page shows only Write). A one-hour live dump, like `notes/f23-hook-payload.md`, settles it.
4. DOM mount time and memory of diff2html's 20 MiB output in the Electron renderer. Only string generation was
   measured.
5. `@pierre/diffs` and `@codemirror/merge` at 50k lines in this app. Only a third-party field report exists for the
   first; nothing for the second.
6. Monaco's real gzip weight (an estimate only).
7. The details of `worktree.symlinkDirectories` and `worktree.sparsePaths`, and the branch naming for background and
   subagent worktrees in Claude Code.
8. The items listed under "How other tools do it".
