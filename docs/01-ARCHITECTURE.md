# 01 — Architecture

## Thesis

**AugDeck is an MCP Apps host wrapped around the terminal.** Claude Code (the real TUI, in a PTY) remains the MCP client; AugDeck is simultaneously that session's MCP server and the render surface the terminal does not have. Claude Code's TUI does not render `ui://` — that is the gap the product fills. Payloads follow the format of the official MCP Apps extension (spec 2026-07-28), which makes the widgets portable to Claude Desktop later.

## Components

```
┌──────────────────────────── AugDeck UI (web) ────────────────────────────┐
│ tabs: [api ●] [webapp ⋯] [infra ✓]                          leader+1..9  │
│ ┌─sidebar────────┐  ┌──────────────────────┐  ┌─contextual panel───────┐ │
│ │ fleet/status   │  │  TERMINAL (xterm.js) │  │ declared by Claude:    │ │
│ │ task board     │  │  claude TUI via PTY  │  │ mermaid, diff, doc,    │ │
│ └────────────────┘  └──────────────────────┘  └────────────────────────┘ │
│ ┌─bottom panel: git changes │ activity │ resources─────────────────────┐ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│ decision taskbar: (api) "Move to pnpm?" [Yes] [No] [View diff]           │
└───────────────────────────────▲──────────────────────────────────────────┘
                                │ 1 WebSocket (JSON + binary PTY frames)
┌───────────────────────────────┴──────────────────────────────────────────┐
│ augdeckd :7777 — PTYs (node-pty + xterm headless) · MCP HTTP (/mcp)      │
│ · hooks ingest (/hooks/:event) · git watcher · SQLite (~/.augdeck)       │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ spawn with env AUGDECK_SESSION + plugin loaded
        claude (session 1..N, each in a PTY; plugin: hooks+skill+.mcp.json)
```

- **augdeckd** (`packages/daemon`): owner of the PTYs and of all state. The UI is disposable; the daemon is the source of truth (tmux model: closing the browser kills nothing).
- **UI** (`packages/ui`): React + Dockview + xterm.js. Session tabs are internal (1 window = the whole augdeck); a hidden terminal does not render.
- **Claude Code plugin** (`plugin/`): packages hooks (telemetry→daemon), skill (teaches when to use UI) and `.mcp.json` (connects the session to the `augdeck` server). Installing the plugin = instrumented session.

## The three information channels

1. **Ambient** (hooks → daemon, zero prompt cost): per-session states, activity feed, git, resources. The operator absorbs the fleet without the model cooperating.
2. **Declarative** (Claude → MCP tools): panels (markdown/mermaid/diff/tasklist), status/goal.
3. **Decisional** (Claude asks, human clicks): `ui_ask` → chip on the taskbar → answer comes back as tool result.

## Key flows (summary)

- **Terminal attach**: UI focuses tab → `attach` → daemon returns a serialized snapshot (xterm headless) → UI hydrates and receives the live binary stream.
- **Session state**: hook arrives at `/hooks/:event` → reducer (contract C4) → `session.upsert` broadcast → badge/tab/sidebar.
- **Question with buttons**: tool `ui_ask` blocks in the daemon → chip on the taskbar → click resolves the Promise → tool result with the choice. Long waits become automatic background in the harness (verified fact below).
- **Persistence**: SQLite write-through + scrollback snapshot; after restart, the tab reattaches the conversation with `claude --resume <id>`.

## Locked decisions (do not re-litigate; rationale in 1 line)

| # | Decision | Why |
|---|---|---|
| 1 | UI engine: web/Chromium. The product is an Electron app that is the daemon's parent (F34); the browser on `localhost` remains valid for dev and for a daemon run from source | MCP Apps = sandboxed iframe; xterm.js WebGL needs the same Chromium on all three OSes; the daemon is already Node |
| 2 | React + TypeScript + Vite | `@mcp-ui/client`/AppBridge and Dockview are React-first |
| 3 | Docking: Dockview | JSON layout serialization, popout, programmatic API |
| 4 | Terminal: `@xterm/xterm` + addons (webgl/fit/serialize/search/web-links) | VS Code standard |
| 5 | Daemon separate from the UI, 1 multiplexed WS | tmux-like attach/detach, multi-viewer, future remote |
| 6 | Internal session tabs; popout is a deliberate exception | cross-session surfaces (fleet/taskbar) are the product |
| 7 | Leader key `ctrl+space` for all shortcuts | does not collide with the browser; own namespace |
| 8 | Panels in 2 levels: native React kinds + sandboxed iframe only for arbitrary HTML | the iframe is a trust boundary, not a render engine |
| 9 | AugDeck's MCP: 1 shared HTTP server, session by header | stdio would multiply 1 process per session |
| 10 | Hooks are the state signal; the JSONL transcript is never a hard dependency | the transcript format is unstable (official docs) |
| 11 | SQLite WAL write-through; no save button | crash-safe by construction |
| 12 | Parking: kill the idle process and reattach with `--resume` | 8–10 sessions × days without paying for idle RAM |
| 13 | Render only what is visible; capped scrollback + log on disk | flat footprint with N sessions |
| 14 | Zero polling: hooks push, fs-watch with debounce, sampling only with the panel open | CPU ~0 on an idle session |

## Verified facts (Claude Code 2.1.220, official docs — design implication)

| Fact | Implication |
|---|---|
| `MCP_TOOL_TIMEOUT` default ~28h; idle timeout 5min HTTP (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`) | blocking `ui_ask` is viable; daemon sends a progress notification ~30s to keep it alive |
| Tool call >2min becomes automatic background (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`, v2.1.212+) | a slow ask does not freeze Claude; the answer arrives as a task — for free |
| Plugins package hooks + skills + MCP servers + commands | the whole session side is ONE plugin (`plugin/`) |
| Current hooks include `SessionStart/End`, `UserPromptSubmit`, `Pre/PostToolUse`, `PostToolUseFailure`, `Notification`, `PermissionRequest/Denied`, `Elicitation(+Result)`, `Subagent*`, `Task*`, `Stop/StopFailure`, `Pre/PostCompact`, `MessageDisplay` | 100% deterministic state machine without parsing output |
| `SessionStart` delivers `session_id`, `transcript_path`, `source` (startup/resume/clear) | automatic tab→conversation map; `--resume` reattaches after reboot |
| MCP server `instructions` are injected (truncated at 2KB) | short instructions, triggers at the start (C3) |
| `tools/listChanged` supported (v2.1.210+) | the toolset can change mid-session (phase 4) |
| TUI does **not** render MCP Apps `ui://` | it is the gap AugDeck fills |
| Named sessions/`--resume`/`-c`; transcript persists in `~/.claude/projects/<slug>/` | processes are cattle, the conversation is the durable asset |

## Non-goals (v1)

No multi-user/auth (localhost only); no fork/reimplementation of the TUI; no custom transcript render (the terminal IS the transcript); no mobile; layout KDL stays post-v1 (JSON first).
