# AugDeck

Desktop app that runs many Claude Code sessions: the real `claude` TUI per tab, panels the agent draws over MCP, a fleet sidebar fed by hooks.

## Map

- `packages/shared` protocol and zod · `packages/daemon` `augdeckd` (PTY, SQLite, WS, MCP, hooks) · `packages/ui` React · `packages/desktop` Electron shell, parent of the daemon · `plugin/` Claude Code plugin · `gates/` browser gates.
- `docs/02-CONVENTIONS.md` governs code. `docs/contracts/` is law; only the orchestrator edits it. Specs: `docs/features/`.
- `docs/STATUS.md` is the state. Read its "Now" section before claiming anything.
- Each directory's `CLAUDE.md` holds its local rules.

## Product boundaries

- Stack: Electron + TypeScript. The app is the parent process; the daemon is its child.
- Criteria, in order: performance, maintenance by agents working from specs, auto-update. KISS.
- Installed as the desktop app, or run from source. No login service, no script updater.
- Removed on purpose, not rebuilt unless the owner asks: spoken summary, panel actions, runners, test panel, commit gate, named layouts, git panel, resources panel, bottom dock, ask and activity feed.
- `~/.cockpit` is read only as the fallback home (`LEGACY_HOME_DIR`); the word appears nowhere else.

## Working here

- Node 22.17.1, pnpm 9. `pnpm -w build`, `pnpm -w typecheck`, `pnpm -w test` exit 0 before a commit.
- Every run uses a temporary `AUGDECK_HOME` and a high `AUGDECK_PORT`. Never port 7777, never `~/.augdeck` or `~/.cockpit`.
- Stop only processes you started, by pid.
- Never drop a table or column: stop reading it and say so in C5.
- A removed feature keeps its spec, with a one-line banner under the title.
- No push, no history rewrite, no release without the owner's explicit OK.

## Language & style (non-negotiable)

- Code, identifiers, comments, commits: **English only**.
- Comments: very terse and rare — only invariants/constraints the code cannot express. Describe how the code works NOW; never history ("was", "used to", "refactored from"), never the obvious, never notes to a reviewer.
- Docs and `CLAUDE.md` files: bullets and tables, no narrative.
- Commits: conventional commits, terse subject (≤60 chars); body only when the diff can't speak for itself.
- Prose to the user may be Portuguese; everything committed to the repo is English.
