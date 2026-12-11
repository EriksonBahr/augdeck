# AugDeck compared with other tools for running Claude Code sessions

AugDeck is an open-source desktop app (Electron; it also runs as a local daemon with a browser UI) that runs many real,
unmodified Claude Code terminal sessions side by side, each in its own tab, and adds a fleet view, panels the agent
declares over MCP, notifications, and state that survives a restart. It is for people who already live in the Claude Code
TUI and keep several long-running sessions open for days.

Last checked: 2026-12-10. Products change quickly. If something here is wrong or out of date, please open an issue or a
pull request; corrections are welcome, especially from the authors of the tools listed.

## At a glance

"unknown" means the product's own pages did not say. It does not mean "no". Sources for every row are in
[Per-product notes](#per-product-notes).

| Product | Runs the real Claude Code TUI | Parallel isolation (git worktrees) | Rich panels declared by the agent | Diff review / merge flow | Notifications | Mobile / remote | Platforms | License |
|---|---|---|---|---|---|---|---|---|
| **AugDeck** | yes | no | yes | no | yes | no | macOS validated; Windows/Linux not yet validated | not yet chosen |
| Claude Code CLI + agent view | yes | yes (default for dispatched sessions) | partial (mods, built-in charts) | partial (`/diff` pane) | yes | partial (via Remote Control) | macOS, Linux, Windows | proprietary |
| Claude Desktop, Code tab | no (GUI) | yes (opt-in) | partial (mods, plan/tasks panes) | yes | yes | partial (SSH and cloud sessions) | macOS, Windows, Linux (beta) | proprietary |
| Conductor | no (Agent SDK) | yes | unknown | yes | unknown | partial (iOS app drives cloud workspaces) | macOS | unknown |
| Paradev (formerly Superset) | yes (terminal; chat view optional) | yes | unknown | yes | yes | yes (paid plan) | macOS; Linux experimental | MIT |
| Claude Squad | yes (tmux) | yes | unknown | partial (diff tab, commit/push) | unknown | unknown | unknown (needs tmux) | AGPL-3.0 |
| CCManager | yes (PTY) | yes (+ optional devcontainers) | unknown | partial (merge worktrees, no diff viewer) | partial (status hooks) | unknown | unknown | MIT |
| Nimbalyst (formerly Crystal) | no (Agent SDK; embedded terminal) | yes | partial (visual editors for files) | yes | yes (iOS push) | yes (iOS) | macOS, Windows, Linux | MIT |
| Vibe Kanban | no (headless `-p`) | yes | unknown | yes (inline comments, PRs) | unknown | partial (tunnels) | unknown | Apache-2.0 |
| opcode | no (GUI over headless CLI) | unknown | unknown | partial (checkpoint diffs) | unknown | unknown | macOS, Windows, Linux | AGPL-3.0 |
| Happy | partial (CLI wraps Claude Code locally; apps use their own UI) | unknown | unknown | unknown | yes (push) | yes | iOS, Android, web, desktop | MIT |
| Switchboard | yes (terminal per session) | yes | unknown | partial (accept/reject diffs) | partial (in-app alerts) | unknown | macOS, Windows, Linux | MIT |
| OpenCockpit | no (Agent SDK; embedded terminal) | unknown | partial (generated HTML apps, code map) | yes (per-turn diffs, line comments) | unknown | yes (phone UI, LAN/Tailscale) | macOS, Linux; Windows experimental | MIT |

Why "runs the real TUI" is a column: some tools drive Claude Code through the Agent SDK or headless mode and draw their
own chat interface; others put the unmodified `claude` terminal app in front of you. Neither is better in general. The
first can render structured output and review flows natively; the second keeps every slash command, keybinding,
mod and setting you already use.

## What AugDeck does differently

**Agent-declared panels next to the real terminal.** AugDeck is an MCP server for each session. The agent can open
and update panels beside the terminal: Markdown, Mermaid diagrams, tables, unified diffs, task lists, progress bars,
stacks of typed components, one-shot HTML in a sandboxed iframe, and small live apps whose state the agent patches
without resending the view and whose buttons can reach the model. Claude Code's docs describe MCP Apps views for
claude.ai, not for the terminal ([MCP docs](https://code.claude.com/docs/en/mcp.md)), so this is the surface AugDeck
adds. Among the tools
checked, the closest are Nimbalyst's visual editors and OpenCockpit's generated HTML apps; neither is described as a
panel API the agent calls mid-session.

**Fleet state from hooks, at zero token cost.** A Claude Code plugin reports hook events to the local daemon, which
keeps a state per session: working, needs you, idle, unread, parked. The sidebar shows each session's goal line, its
current tool with a live clock, and a preview of the last message, sorted by urgency. A taskbar mirrors the permission
and input prompts the TUI is showing, and flags a tool call that has run unusually long. None of this needs the
model's cooperation.

**Built for many sessions kept for days.** Idle sessions can be parked: the `claude` process is stopped to free memory,
and focusing the tab resumes the same conversation with `claude --resume`. Sessions untouched for a configurable
number of days move to a searchable history and can be restored. State is written through to SQLite: after a crash or
restart, tabs, panels, layout and the frozen scrollback come back before any process is resumed. An existing
conversation started elsewhere can be imported by its id.

**Your own binary, your own subscription.** AugDeck spawns the `claude` already installed on your machine, signed in
your usual way. It does not proxy the model, re-implement the agent loop, or handle claude.ai credentials. That matches
Anthropic's terms for products that run Claude Code
([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md)), and it keeps the subscription
login. Anthropic does not let third-party apps offer claude.ai login for the Agent SDK
([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview.md)).

**Keyboard-first workspace.** Everything is reachable from a leader key (`ctrl+space`). Sessions can be grouped in the
tab strip and the fleet can be scoped to a group. Notifications are OS notifications with an optional sound and a
counter in the window title.

**Not there yet:** git worktree isolation per session; answering permission prompts from the taskbar (it mirrors them
today); any remote or mobile access (the daemon refuses non-loopback origins); support for agents other than Claude
Code; signed and notarized installers and end-to-end auto-update; validation on Windows and Linux.
Sessions currently start with Claude Code's permission prompts bypassed by default (configurable). That default is
under review.

## Where the alternatives are stronger

- **Worktree isolation and review-to-merge flows.** Conductor, Paradev, Claude Squad, CCManager, Nimbalyst, Vibe
  Kanban and Switchboard give each task its own worktree and branch, and most add diff review with comments, PR
  creation or merge. Claude Code's agent view isolates dispatched sessions in worktrees by default, and the Desktop
  Code tab adds line comments, PR status and auto-fix of failing checks. AugDeck has none of this: sessions run in the
  directory you pick, and diffs appear only when the agent declares them.
- **Mobile and remote access.** Happy, Nimbalyst (iOS), Paradev (paid plan), OpenCockpit (phone UI) and Anthropic's
  Remote Control let you check on or steer sessions away from the desk. AugDeck is local only.
- **Cloud execution.** Conductor cloud workspaces, Paradev cloud workspaces (Team and Ultra plans) and Claude Desktop
  cloud sessions keep working with your computer off. AugDeck runs everything on your machine.
- **More than one agent.** Almost every third-party tool here also runs Codex, and many run Gemini CLI, OpenCode,
  Cursor Agent, Amp and others. AugDeck runs Claude Code only.
- **Preview browser and editors.** Paradev, Vibe Kanban and the Desktop Code tab have an in-app browser for dev
  servers. Nimbalyst has WYSIWYG editors for Markdown, mockups, Mermaid and Excalidraw. AugDeck shows what the agent
  declares but has no browser pane or editor.
- **Maturity and community.** Vibe Kanban, Happy, opcode and Paradev each have well over 15,000 GitHub stars
  (2026-12-10). Switchboard, Nimbalyst and Claude Desktop ship installers for macOS, Windows and Linux. AugDeck is
  pre-1.0 (0.6.1), validated end to end on macOS only, with an unsigned build.
- **Usage analytics and checkpoints.** opcode tracks cost and tokens per model and project, and offers checkpoints with
  restore and fork. AugDeck shows neither.
- **Native features need no extra install.** Agent view already does fleet state, peek-and-reply, notifications and
  reaping of idle processes, which overlaps with AugDeck's sidebar and parking.

## Claude Code's own features

Claude Code has grown a lot of what multi-session tools offer. Each Anthropic surface below, and how AugDeck relates to
it:

- **Agent view and background sessions** ([docs](https://code.claude.com/docs/en/agent-view.md), research preview).
  `claude agents` lists background sessions as working, needs input, idle, completed, failed or stopped. You can peek
  and reply, attach and detach, and get a notification when a session needs input or finishes. Dispatched sessions get
  their own worktree, and processes idle for about an hour are stopped and resume on reply. *Relation: overlaps* with
  the fleet sidebar and parking. AugDeck keeps each session in a visible terminal tab with panels beside it; agent view
  keeps them in the background of one terminal. A future AugDeck could read `claude agents --json`, the documented way
  to read session state from outside, to show sessions it did not start.
- **Claude Desktop, Code tab** ([docs](https://code.claude.com/docs/en/desktop.md)). A GUI with parallel sessions,
  split view, a draggable pane layout (chat, diff, terminal, browser, files, plan, tasks) with pop-out windows,
  opt-in worktrees, diff comments, PR monitoring, OS notifications and cloud, SSH or WSL sessions. It runs on macOS,
  Windows and Linux (beta). *Relation: overlaps* in purpose. The difference is the interface: the Code tab is a chat GUI,
  AugDeck is the terminal TUI. If you do not need the TUI, the Code tab covers more.
- **Remote Control** ([docs](https://code.claude.com/docs/en/remote-control.md)). Continues a local session from
  claude.ai/code or the Claude mobile apps while it keeps running on your machine, with optional push notifications.
  It needs a Pro, Max, Ultra, Team or Enterprise plan (not API keys); on Team and Enterprise an Owner enables it.
  *Relation: complements.* Remote access is out of scope for AugDeck. Each AugDeck tab is an unmodified `claude`, so
  Remote Control could in principle be used from it; we have not tested that combination.
- **Mods** ([overview](https://code.claude.com/docs/en/plugins/mods/overview.md)). Plugins whose JavaScript runs
  inside Claude Code and can draw panes beside the transcript, a band above the prompt, buttons and text fields, in the
  terminal, the Desktop Code tab and the VS Code extension. They are on by default from v2.1.287 and are not sandboxed.
  Built-in mods include the `/diff` pane and a charts mod. Third-party mods already offer terminal dashboards, for
  example [claude-flightdeck](https://github.com/scasella/claude-flightdeck). *Relation: overlaps and could build on.*
  Mods draw inside one session, and their docs describe panes, bands, buttons and text fields rather than HTML or
  `ui://` views. A view across sessions with HTML panels is where AugDeck sits. AugDeck could ship a mod to read session state more precisely.
- **Projects** ([docs](https://code.claude.com/docs/en/claude-projects.md), public beta on claude.ai/code and
  Desktop). A coordinator conversation starts parallel threads, mostly in the cloud, with an overview grouped as
  waiting on you, working and ready for review. *Relation: overlaps* with the fleet idea, in the cloud and in
  Anthropic's UI.
- **Cross-session messaging** ([docs](https://code.claude.com/docs/en/cross-session-messaging.md)) lets sessions
  message each other natively. AugDeck does not add anything here.

A note on cost: each parallel session uses your plan's quota on its own
([agent view](https://code.claude.com/docs/en/agent-view.md)). That holds for AugDeck and for every tool on this page.

## Choosing

- **Pick AugDeck if** you work in the Claude Code TUI, keep many sessions open for days, and want a fleet view plus
  diagrams, tables and small apps the agent puts beside the terminal.
- **Do not pick AugDeck if** you need worktree isolation, a review-and-merge flow, mobile access, cloud execution,
  agents other than Claude Code, or a signed build on Windows or Linux today.
- **Claude Code agent view** if you want a native fleet of background sessions with nothing extra to install.
- **Claude Desktop Code tab** if you prefer a GUI with diff review, PR monitoring, a preview browser and cloud sessions.
- **Conductor** if you are on a Mac and want a Mac app for parallel agents in worktrees, through review to merge.
- **Paradev** if you want the real agent CLIs in worktrees with diff review, a preview browser, and optional mobile and
  cloud on paid plans.
- **Claude Squad** if you want a light terminal-only manager on tmux with worktrees.
- **CCManager** if you want a terminal manager without tmux, with worktrees, devcontainers and many supported CLIs.
- **Nimbalyst** if you want visual editing of what agents write, a session kanban and an iOS companion.
- **Vibe Kanban** if you plan work as kanban issues and run any agent per issue; note the company behind it has shut
  down and the project is community-maintained.
- **opcode** if you want a GUI for custom agents, session browsing, checkpoints and usage analytics.
- **Happy** if what you need most is to continue sessions from your phone, end-to-end encrypted.
- **Switchboard** if you want to browse, search and resume Claude Code and Codex sessions in a desktop app with
  terminal cards.
- **OpenCockpit** if you want a self-hosted web console for many models with browser, database and code-graph tools.

## Per-product notes

Stars and release dates are as of 2026-12-10.

**Claude Code CLI and agent view** (Anthropic)
- `claude agents` shows background sessions by state; peek, reply, attach; worktree per dispatched session; idle
  reaping with resume ([agent view](https://code.claude.com/docs/en/agent-view.md)).
- Research preview; notifications go through your terminal's notification channel (same page).
- Use is subject to Anthropic's terms ([LICENSE](https://github.com/anthropics/claude-code/blob/main/LICENSE.md)).

**Claude Desktop, Code tab** (Anthropic)
- GUI sessions with pane layout, opt-in worktrees, diff comments, PR monitoring, OS notifications; local, SSH, WSL and
  cloud sessions; macOS, Windows, Linux beta ([desktop docs](https://code.claude.com/docs/en/desktop.md)).
- Mods run in the Code tab too ([mods overview](https://code.claude.com/docs/en/plugins/mods/overview.md)).

**Conductor** ([site](https://www.conductor.build), [docs](https://www.conductor.build/docs/))
- Mac app that runs Claude Code, Codex, Cursor, OpenCode and other agents in parallel workspaces, each a git worktree
  with its own branch ([workspaces](https://www.conductor.build/docs/concepts/workspaces-and-branches)).
- Runs Claude Code through the Claude Agent SDK
  ([subscription update](https://www.conductor.build/blog/claude-subscription-update)).
- Review the diff, open a PR, merge, archive ([docs](https://www.conductor.build/docs/)); cloud workspaces run on
  Linux and can be driven from the iOS app ([skill file](https://www.conductor.build/.well-known/agent-skills/conductor/SKILL.md)).
- Announced joining Meta on 2026-11-04
  ([changelog](https://www.conductor.build/changelog/0.93.0-conductor-is-joining-meta)); a 2026-11-13 entry says it
  is not shutting down ([changelog](https://www.conductor.build/changelog/0.94.2-conductor-is-back)). Latest
  changelog entry 0.104.0, 2026-12-04 ([changelog](https://www.conductor.build/changelog)). Pricing: see
  [conductor.build/pricing](https://conductor.build/pricing).

**Paradev, formerly Superset** ([repo](https://github.com/ParadevAI/Paradev))
- Desktop app that runs installed CLI agents (Claude Code, Codex, OpenCode, Cursor Agent, Gemini CLI, Amp and others)
  in a terminal, with an optional chat view; each in its own worktree and branch.
- Sidebar with working indicators, a chime on finish, a dock badge when one needs you; diff comments, PR status and
  merge; in-app browser.
- Mobile apps and remote access on Pro; cloud workspaces on Team and Ultra. macOS; Linux experimental; no Windows yet.
- MIT. About 17,300 stars; latest release desktop-v2.0.16, 2026-12-08.

**Claude Squad** ([repo](https://github.com/smtg-ai/claude-squad))
- Terminal app that runs Claude Code, Codex, Gemini, Aider and others in tmux sessions, each in a git worktree.
- Preview and diff tabs; commit and pause, commit and push, resume.
- AGPL-3.0. About 9,000 stars; latest release v1.0.20, 2026-08-20.

**CCManager** ([repo](https://github.com/kbwo/ccmanager))
- CLI manager that runs agent CLIs in its own PTYs (no tmux), with worktrees, multi-project mode and optional
  devcontainers.
- Detects busy, waiting and idle; status hooks can run your own commands, for example a desktop notification.
- Supports Claude Code, Gemini CLI, Codex CLI, Cursor Agent, Copilot CLI, Cline CLI, OpenCode, Kimi CLI and others.
- MIT. About 1,300 stars; latest release v4.4.11, 2026-10-27.

**Nimbalyst, formerly Crystal** ([repo](https://github.com/nimbalyst/nimbalyst), [site](https://nimbalyst.com),
[Crystal](https://github.com/stravu/crystal))
- Electron desktop app with an agent window, session kanban, worktrees, accept/reject diffs, embedded terminal, and
  WYSIWYG editors for Markdown, mockups, Mermaid, Excalidraw and CSV.
- Packages the Claude Agent SDK ([packaging doc](https://github.com/nimbalyst/nimbalyst/blob/main/docs/ELECTRON_PACKAGING.md));
  works with your existing Claude Code or Codex subscription or API key ([site](https://nimbalyst.com)).
- iOS companion with push when an agent waits for input. macOS, Windows, Linux. Free for individuals; MIT.
- About 2,200 stars (Crystal, now pointing to Nimbalyst: about 3,100); latest release v0.85.2, 2026-12-07.

**Vibe Kanban** ([repo](https://github.com/BloopAI/vibe-kanban))
- Kanban issues plus workspaces with a branch, terminal and dev server; supports Claude Code, Codex, Gemini CLI,
  Copilot, Amp, Cursor, OpenCode and others; diff comments sent back to the agent; PRs; preview browser.
- Runs Claude Code headless with `-p` and stream-json
  ([executor source](https://github.com/BloopAI/vibe-kanban/blob/main/crates/executors/src/executors/claude.rs)).
- The company behind it shut down on 2026-04-10; the project continues open source and community-maintained, local
  workspaces keep working ([announcement](https://vibekanban.com/blog/shutdown)).
- Apache-2.0. About 29,000 stars; latest release 2026-12-05.

**opcode** ([repo](https://github.com/winfunc/opcode))
- Tauri desktop GUI for Claude Code: custom agents, session browsing and resume, checkpoints with diff, usage
  analytics, MCP server management.
- Drives the `claude` CLI with stream-json output
  ([source](https://github.com/winfunc/opcode/blob/main/src-tauri/src/commands/claude.rs)).
- README says prebuilt executables "will be published soon"; latest GitHub release v0.2.0, 2025-08-31; last push
  2026-11-06. AGPL-3.0. About 22,500 stars.

**Happy** ([repo](https://github.com/slopus/happy), [site](https://happy.engineering/))
- CLI that wraps Claude Code and Codex in your terminal so you can continue from the phone; mobile apps (iOS, Android,
  web) and a desktop app; end-to-end encrypted sync through a relay server; push notifications.
- Supports Claude, Codex and Grok with existing subscription sign-ins, and other agents through ACP.
- MIT. About 25,000 stars; latest CLI release cli-1.2.5, 2026-09-22; repository active today.

**Switchboard** ([repo](https://github.com/doctly/switchboard))
- Electron app to browse, search and manage Claude Code and Codex sessions; each open session renders its full
  terminal in a card; worktree management; Claude diffs you can accept or reject; in-app alerts when a session waits.
- Installers for macOS, Windows and Linux. MIT. About 370 stars; latest release v0.0.36, 2026-09-17.

**OpenCockpit** ([repo](https://github.com/Surething-io/cockpit), [site](https://opencockpit.dev))
- Self-hosted web app (with a desktop wrapper) for Claude through the Agent SDK, plus Codex, Grok and other models;
  embedded terminal; per-call and per-turn diffs with line comments; browser, database and code-graph tools.
- Phone UI and remote access over LAN or Tailscale with a token. macOS and Linux; Windows experimental.
- MIT. About 50 stars; latest release v1.1.15, 2026-12-10.

**Checked and left out**
- [Quarterdeck](https://github.com/berrydev-ai/quarterdeck): a local board for parallel agents with worktrees and
  review; no stars, no release, last push 2026-05-05.
- [Agent Cockpit](https://agent-cockpit.dev) ([repo](https://github.com/agent-cockpit/agent-cockpit)): a local
  dashboard for Claude Code and Codex sessions; last release 2026-04-25, last push 2026-06-03.
- [Flightdeck](https://github.com/justinchuby/flightdeck) (npm `@flightdeck-ai/flightdeck`): multi-agent team
  orchestration with a web UI; last push 2026-07-09.
- [Orrery](https://offskylab.github.io/Orrery/): an MCP server that lists and resumes sessions across CLIs; not a
  session supervisor.

## Trademark note

AugDeck is an independent project. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude, Claude
Code and Anthropic are trademarks of Anthropic. All other product names are the property of their respective owners and
are used here only to identify them.
