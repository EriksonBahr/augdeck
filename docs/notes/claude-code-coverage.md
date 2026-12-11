# Coverage of Claude Code features in the AugDeck

Audit snapshot — 2026-08-02 (manual, outside the orchestrator flow; the operational source of truth
remains `docs/STATUS.md`). Legend: ✅ implemented · 📋 planned ·
🤔 considered/deferred · ❌ discarded.

| Claude Code feature | Status in the augdeck | Where / Reason |
|---|---|---|
| Hooks (SessionStart/End, UserPromptSubmit, Pre/PostToolUse, PostToolUseFailure, Notification, PermissionRequest/Denied, Elicitation±Result, Subagent\*, Task\*, Stop/StopFailure, Pre/PostCompact, MessageDisplay) | ✅ Implemented | C2/F06/F07 — backbone of the ambient state; fire-and-forget, never blocks the session |
| Hook returning `additionalContext` | 📋 Planned | F15-refinement (phase 4): mechanical fallback for the skill trigger; F19 tier 2: profile→context. Requires a C2 bump (pure mirror today) |
| PreToolUse returning `permissionDecision` | 🤔 Considered → v2 | C2: v1 is mirror mode (chip "go to session"); intercepting changes the risk model |
| Plugin (hooks+skill+mcp bundle) | ✅ Implemented | F06; real namespace `plugin:augdeck:augdeck` verified live (C3) |
| Skills | ✅ Draft implemented | F15; open risk no. 1: does not fire on a "do X" prompt — refinement in phase 4 |
| Custom plugin slash commands | ❌ Discarded (v1) | leader key + palette cover the operator; no slash injection |
| MCP server (streamable HTTP) | ✅ Implemented | F08; 1 process for all sessions, identity by header |
| Server `instructions` (2KB) | ✅ Implemented | synced byte-for-byte with a test |
| Progress notifications | ✅ Implemented | `ui_ask` keepalive every 30s |
| Auto-background of a tool >2min | ✅ Leveraged | a slow ask does not stall the loop — harness behavior became design |
| `tools/listChanged` (dynamic toolset) | 🤔 Considered | no consumer |
| MCP Apps (`ui://`, ext-apps/AppBridge) | 📋 Planned | F17 (phase 4) — the augdeck is the Apps host the TUI is not |
| Elicitation as a question channel | ❌ Discarded | renders in the TUI, not in the cross-session taskbar; `ui_ask` gives the right UX. Elicitation hooks mirrored as `needs_you` (✅) |
| MCP prompts / resources (@-mention) | ❌ Discarded (v1) | no use case: the flow is server→UI, and the skill guides the model |
| `--resume` + `SessionStart.source` | ✅ Implemented | F12 — lazy resume, automatic rebind, tabs survive a reboot; C2 1.4.0 — only the tab's `claude` rebinds (`CLAUDE_PID`) |
| Import of an existing conversation into a tab | ✅ Implemented (post-MVP) | C1 1.4/1.5 — `session.create.resume` + `session.lookup` |
| JSONL transcript as a data source | ❌ Discarded (hard dependency) | unstable format; isolated best-effort exceptions (import cwd; preview via `MessageDisplay` hook; transcript existence before `--resume`, C2 1.4.0) |
| Named sessions (`claude -n`) | ❌ Discarded | the durable identity is the augdeck's `sid`; the name belongs to the tab |
| Native multi-session (desktop tabs / agents view) | ❌ Discarded as a dependency | the augdeck has its own tabs + cross-session surfaces; they coexist |
| Agent SDK as the UI base | ❌ Discarded | the SDK does not host the interactive TUI; a real terminal in a PTY is the thesis |
| OTel / statusline (context %, cost) | 🤔 Considered → deferred | F16 uses `ps`; `contextPct`/`costUsd` optional if an existing source exists |
| MCP timeouts (`MCP_TOOL_TIMEOUT`/idle) | ✅ Solved by design | progress notifications make touching env unnecessary |
| Native TUI permissions | ✅ Mirrored | `PermissionRequest/Denied` → `needs_you` chip; the answer stays in the terminal (v1) |
| Native per-tab worktrees | 🤔 Considered, never planned | cited in the original roadmap; no FXX specifies it — proposal candidate |

Summary: 11 implemented · 2 planned (both phase 4) · 4 considered/deferred · 7 discarded
with a reason. Most critical planned item: `additionalContext` — unblocks risk no. 1 (skill on a
work prompt). Loose idea still without a doc: a "turn timeline" panel (F21) from the
`events` table.
