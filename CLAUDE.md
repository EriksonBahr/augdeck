# AugDeck

A desktop app that runs many Claude Code sessions in one window: the real `claude` terminal per tab, panels the agent draws next to it, and a sidebar showing which sessions need you. What it does and how to install it: [README.md](README.md).

## Layout

| Path | What |
|---|---|
| `packages/shared` | Protocol types and zod schemas every package uses |
| `packages/daemon` | `augdeckd`: PTYs, SQLite state, WebSocket bus, MCP server, hook ingest |
| `packages/ui` | React interface: terminal tabs, panels, fleet sidebar |
| `packages/desktop` | Electron shell; starts the daemon as its child process |
| `plugin/` | Claude Code plugin loaded into every session: hooks, MCP wiring, skills |
| `e2e/` | End-to-end scenarios (Gherkin, Playwright, the real `claude`); local only |
| `docs/` | Architecture, conventions, contracts, feature specs |

## Read before changing code

- [docs/01-ARCHITECTURE.md](docs/01-ARCHITECTURE.md): how the pieces fit.
- [docs/02-CONVENTIONS.md](docs/02-CONVENTIONS.md): code rules, stack and versions.
- [docs/03-TESTING.md](docs/03-TESTING.md): test tiers and which end-to-end tags a change needs.
- `docs/contracts/`: C1 wire protocol, C2 hooks, C3 MCP tools, C4 session state, C5 storage, C6 keys and layout.
- `docs/features/`: one spec per feature, with its acceptance criteria.
- [docs/STATUS.md](docs/STATUS.md): what is done and decided; its "Now" section is the current state.
- [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
- A directory's own `CLAUDE.md` holds its local rules.

## Commands

```bash
pnpm i
pnpm -w build && pnpm -w typecheck && pnpm -w test    # all three exit 0 before a commit
pnpm dev                                              # daemon and UI with reload
pnpm --filter @augdeck/desktop dev                    # the app from the working tree
AUGDECK_HOME=/tmp/augdeck-dev AUGDECK_PORT=47000 pnpm dev    # beside an AugDeck already running
pnpm e2e --tags "@panels and not @journey"            # end to end, after build; which tags: e2e/CLAUDE.md
```

Node 22.17.1, pnpm 9.

## Rules

- A change in behaviour changes its contract first: edit `docs/contracts/`, bump the version in the header, add a changelog entry. A test pins those versions to the daemon's.
- Run and test on a temporary `AUGDECK_HOME` and a high `AUGDECK_PORT`. Port 7777 and `~/.augdeck` belong to the AugDeck the developer is using.
- Stop only processes you started, by pid.
- Never drop a table or column: stop reading it and say so in C5.
- A removed feature keeps its spec, with a one-line banner under the title. `docs/STATUS.md` lists what was removed and why; open an issue before bringing one back.
- The stack is Electron and TypeScript end to end. Priorities, in order: performance, code an agent can maintain from the specs, automatic updates.

## Style

- Everything in the repository is English.
- Comments are rare and terse: only an invariant or constraint the code cannot express. They describe how the code works now, never its history, never the obvious.
- Docs and `CLAUDE.md` files: bullets and tables, no narrative.
- Commits: conventional commits, subject of 60 characters or fewer, a body only when the diff cannot speak for itself.
