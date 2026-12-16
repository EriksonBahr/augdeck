# AugDeck

**A desktop app for running many Claude Code sessions at once.** Each session is the real,
unmodified `claude` terminal in its own tab. Around it, AugDeck shows what a terminal cannot:
panels the agent draws itself, the state of every session at a glance, and a notification when
one of them needs you.

AugDeck uses the Claude Code you already have, with your own login and subscription. It does not
proxy, replace or re-implement the model.

![Seven Claude Code sessions in AugDeck: the fleet shows three at work, one turns amber when it needs an answer and is answered in its terminal, and another opens next to the diagram it drew](docs/assets/augdeck-overview.gif)

Seven sessions, three at work. One asks a question and is answered in its terminal; another drew a
diagram, and its panel opens with it. The waits for the model are cut.

> **Status: pre-1.0.** Validated on macOS and Windows. The Linux build exists and is not yet
> validated. Installers are unsigned for now.

## What it does

- **Many sessions, one window.** Eight or ten sessions in tabs and groups, each a real PTY. Idle
  sessions can be parked to free memory and resumed later; old ones move to a history you can
  restore from.
- **Start from what is open.** The first window lists the Claude Code sessions running in your other
  terminals and imports the ones you pick, grouped by folder.
- **Panels the agent declares.** Through an MCP server that every session gets automatically,
  Claude can put a Mermaid diagram, a table, a diff, a progress bar, a task list or a small
  sandboxed HTML app next to its terminal — and update it as it works.
- **Review next to the terminal.** One key shows the session folder's git diff as a summary you
  open file by file. Claude's findings sit under the lines, you add your own, and one button
  sends them all back to the session. Any panel opens over the whole window and zooms.
- **Fleet state without spending tokens.** A sidebar shows which sessions are working, which are
  waiting for you and which have unread output. It is driven by Claude Code hooks, not by asking
  the model.
- **It tells you when to look.** OS notifications, an optional sound and a counter in the window
  title.
- **It survives a restart.** Quit the app or crash the machine: tabs, panels and layout come back,
  and each conversation continues with `claude --resume`.
- **Keyboard first.** A leader key (`ctrl+space`) and a command palette.

![Finding sessions with the command palette: cmd+K, a few letters of a name, enter, three times, then a jump by tab number](docs/assets/augdeck-palette.gif)

Any session is a few keys away: `cmd+K`, part of its name or folder, enter. The panels of the
session you land on come with it.

![Asking Claude Code for an interactive checkout wireframe: it builds a live panel next to the terminal, and the clicks on quantities, steps and the desktop view happen in the panel](docs/assets/augdeck-app-panel.gif)

Asking for an interactive wireframe. The agent builds it as a live panel, and clicking through it
costs no round trip to the model. The wait is sped up.

The key labels and the pointer in these recordings are drawn by the recording, not by AugDeck.

![A session in AugDeck: its group's sessions on the left, the Claude Code terminal in the middle, and a flow diagram the agent drew on the right](docs/assets/augdeck-diagram.png)

How it compares with other tools, including where they are stronger:
[docs/COMPARISON.md](docs/COMPARISON.md).

## Requirements

- [Claude Code](https://code.claude.com) installed and signed in (`claude` on your `PATH`).
- To build from source: Node 22 (see `.nvmrc`) and `pnpm` 9 or newer.

## Install

### The desktop app

Installers for macOS (Apple Silicon), Windows (x64) and Linux (x64) are attached to each
[release](../../releases). Until the builds are signed, macOS and Windows block or warn on first
launch and automatic updates are off: the app shows a notification when a newer release is out (on
macOS also "Download AugDeck <version>…" in the app menu), and you install it by hand.

| System | First launch of an unsigned build |
|---|---|
| macOS | Move the app to Applications, then `xattr -dr com.apple.quarantine /Applications/AugDeck.app`. Or try to open it once and allow it under System Settings → Privacy & Security → Open Anyway. |
| Windows | SmartScreen: More info → Run anyway. |
| Linux | `chmod +x AugDeck-*.AppImage`, or install the `.deb`. |

### From source

```bash
git clone https://github.com/EriksonBahr/augdeck.git && cd augdeck
pnpm i && pnpm -w build
pnpm --filter @augdeck/desktop dist    # installer in packages/desktop/dist/release
```

To hack on it instead, `pnpm dev` starts the daemon and the UI with reload, and
`pnpm --filter @augdeck/desktop dev` runs the app from the working tree. The app is a shell
around a local daemon that also works on its own: `pnpm --filter @augdeck/daemon start`, then open
`http://127.0.0.1:7777` in a browser.

The app writes the daemon's log to `daemon.log` in the AugDeck home (see Configuration); run on
its own, the daemon logs to its terminal.

## Security, in three lines

- The daemon listens on `127.0.0.1` only and refuses any request whose origin or host is not
  local, so a web page cannot reach it. There is no remote access yet.
- Claude Code asks before it runs a tool, as it does in any terminal. AugDeck changes none of
  its permission settings.
- More, and how to report a vulnerability: [SECURITY.md](SECURITY.md).

## Configuration

| Variable | Default | What it does |
|---|---|---|
| `AUGDECK_HOME` | `~/.augdeck` | Where state, config and logs live |
| `AUGDECK_PORT` | `7777` | The daemon's port on `127.0.0.1` |
| `AUGDECK_SKIP_PERMISSIONS` | off | `1` starts every session with `--dangerously-skip-permissions`; the desktop app takes `--skip-permissions` for the same |
| `AUGDECK_CMD` | `claude` | The command each tab runs |

Per-user settings live in `config.json` and `keybindings.json` in that home.

A machine whose data is in the home earlier builds used keeps working from there: when `AUGDECK_HOME` is unset, `~/.augdeck` holds no `state.db` and `~/.cockpit` does,
the home is `~/.cockpit`, used as it is, and the daemon's log says so at start. Nothing is moved.

## How the repository is organised

```
packages/shared    protocol types and schemas, shared by everything
packages/daemon    augdeckd: PTYs, state, hooks ingest, the MCP server, the HTTP/WebSocket API
packages/ui        the React UI the daemon serves
packages/desktop   the Electron shell that starts the daemon and shows the UI
plugin/            the Claude Code plugin every session loads (hooks, skills, MCP config)
docs/              architecture, contracts between the parts, one spec per feature
```

Start with [docs/01-ARCHITECTURE.md](docs/01-ARCHITECTURE.md). `docs/contracts/` defines the
protocol between daemon, UI and plugin; `docs/STATUS.md` records what is done and what was decided.

This codebase is written by AI agents working from those specs, one feature per agent, under a
human who decides what gets built. `docs/00-ORCHESTRATION.md` describes that process; it is
internal working material, published as it is.

## Contributing

```bash
pnpm i && pnpm -w build && pnpm -w typecheck && pnpm -w test
```

All of that runs on every pull request, along with a secret scan of the history. Read
[docs/02-CONVENTIONS.md](docs/02-CONVENTIONS.md) before sending code.

## License

[MIT](LICENSE).

---

AugDeck is an independent project. It is not affiliated with or endorsed by Anthropic. "Claude"
and "Claude Code" are trademarks of Anthropic.
