# F11 — Ambient Git panel (watcher + changes + diff)

Phase: 3 · Depends on: F03, F04 (uses F10's diff renderer if merged) · Parallel with: F12, F14
Contracts: C1 (git.status, git.diffFile) · Ownership: `packages/daemon/src/git/**`, `packages/ui/src/git-panel/**`

## Goal

A live summary of git changes per session without Claude spending a token — a pure ambient channel.

## Spec (daemon)

- `GitWatcher` per session: detect the cwd's repo root (`git rev-parse --show-toplevel`; non-repo → `git.status` with `repoRoot: null`, no watcher).
- Watch: recursive `fs.watch` of the repo root (ignore `.git/objects`, `node_modules`, transient `.git/index.lock`) with **500ms debounce and a 2s minimum interval** between collections; collection = `git status --porcelain=v2 --branch` + `git diff --numstat` (+ staged) via execFile with a 5s timeout; parse → `git.status` (C1) only if it changed (hash of the result).
- `git.diffFile {sid, path}` → `git diff -- <path>` (fallback `diff --cached`, untracked → content as a new-file diff; 1MB limit → truncate with a warning in the unified).
- Sessions in the SAME repo share a watcher (refcount).

## Spec (UI)

- "Git" panel in the bottom group (`leader+g` focuses/opens): branch + ahead/behind + file list (color-coded status, +/-), header with totals; click on a file → `git.diffFile` → renders with F10's `diff` kind (direct import of the component) in a detail area of the panel itself (internal split).
- Session without a repo: polite empty state ("not a git repository").

## Acceptance

1. Edit/create/delete a file in the session's repo → the panel updates <1s; saving 50 files at once (checkout) → ONE collection (debounce works).
2. Diffs of modified, staged and untracked files open correctly.
3. Large repo (e.g.: a clone of this monorepo with node_modules): daemon CPU ~0 when idle (no watcher event loop — validate with Activity Monitor and report).
4. 2 sessions in the same repo: 1 watcher (the log confirms), both receive status.
5. Unit: porcelain v2 parser with fixtures (renamed, untracked, staged+unstaged simultaneously).
