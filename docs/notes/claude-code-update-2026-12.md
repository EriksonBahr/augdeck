# Claude Code update: what changed for AugDeck (2026-12)

Research note, 2026-12-10. Outside the orchestrator flow; nothing here changes a contract by itself.

| | |
|---|---|
| Installed `claude` | **2.1.341** (`claude --version`) |
| Latest release | **2.1.341** (`npm` dist-tags: `latest` 2.1.341, `stable` 2.1.332; [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md) top entry) |
| Version `docs/01-ARCHITECTURE.md` was verified against | 2.1.220 |
| Releases in between | 2.1.221 → 2.1.341, about 7,700 changelog bullets |

Sources, most trusted first: local `claude --help` and subcommand `--help`; the docs at `code.claude.com/docs/en/*.md`
(index: <https://code.claude.com/docs/llms.txt>); the changelog in `anthropics/claude-code`; the MCP spec. "CL x.y.z" below
means the changelog entry for that version. No interactive or `-p` session was started.

## Summary

1. **There is no CLI feature called "threads".** The only thing Anthropic calls "threads" is the worker sessions of
   **Projects** (public beta, claude.ai/code and the Desktop app), plus Slack threads in Claude Tag. What a wrapper like
   ours can actually use is **agent view / background sessions** (`claude agents`, `--bg`, `/fork`, `/branch`) and
   **cross-session messaging**.
2. **The biggest new third-party route is "mods"**: plugins whose JS/TS hooks module runs inside Claude Code (on by default
   since 2.1.287). A mod can draw panes and buttons in the TUI, read live session state and usage, fill or submit the
   prompt, and message other sessions. This route is worth more to us than anything else in the list, and it also
   competes with us most directly.
3. **Two of our signals are dead on current models.** Since 2.1.233, `TodoWrite`/`TaskCreate` are off on Opus 4.8,
   Sonnet 5, Fable 5 and newer. So the `todos` mirror and the `TaskCreated/Completed` → `bgTasks` count never fire.
   A third gap: `Stop` never fires on an interrupt, and we don't subscribe to the new `Interrupt` hook, so a tab can stay
   `working` after Esc.
4. **MCP:** Claude Code's client now speaks the 2026-07-28 **stateless** revision. Our SDK‑1.x server, keyed by
   `Mcp-Session-Id`, keeps working on the legacy handshake. Identity by the `x-augdeck-session` header survives the new
   revision. Server `instructions` can now be 4,096 characters (was 2,048). The TUI still has no `ui://` rendering.
5. **Native overlap has grown a lot:** agent view (fleet + needs-input + process reaping), the Desktop Code tab (parallel
   sessions, pane layout, notifications), Remote Control (phone), and OSC 7501 tab status in terminals. AugDeck's
   remaining edge: the real TUI, a cross-session taskbar, and panels the agent declares, all in one window.

## What broke or will break

| Change | Since | What it affects in AugDeck | Action |
|---|---|---|---|
| Task-tracking tools (`TodoWrite`, `TaskCreate/Get/Update/List`) not offered on Opus 4.8, Sonnet 5, Fable 5, Mythos 5 and newer; `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` brings them back | CL 2.1.233 (narrowed in CL 2.1.268); [env-vars](https://code.claude.com/docs/en/env-vars.md) | `packages/daemon/src/hooks/todos.ts` (`TodoWrite` → ambient `todos` panel) never fires. `TaskCreated`/`TaskCompleted` → `bgTasks±1` (C2 table, `reducer.ts` `withBgTasks`) never fires. The `TaskCreated` hook only fires for `TaskCreate` ([hooks](https://code.claude.com/docs/en/hooks.md#taskcreated)), i.e. to-do items, never background work | Count background work from `SubagentStart/Stop` and from `background_tasks`, which `Stop`/`SubagentStop` now carry. Either drop the `todos` mirror, or decide on purpose to spawn with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`, which changes model behaviour. C2 bump |
| `Stop` "does not run if the stoppage occurred due to a user interrupt"; new `Interrupt` hook (`source`: `user`/`session`/`system`) | `Interrupt` added CL 2.1.335; [hooks#stop](https://code.claude.com/docs/en/hooks.md#stop) | `plugin/hooks/hooks.json` has no `Interrupt`. `reducer.ts` only leaves `working` on `Stop`/`StopFailure`, so Esc leaves the tab `working` (and the fleet sidebar wrong) until the next prompt | Subscribe to `Interrupt` → `idle` and clear `needsYou`. C2 bump. Gap, not a regression |
| `PermissionDenied` fires only on auto-mode classifier denials; "doesn't run when you deny a permission dialog" | [hooks#permissiondenied](https://code.claude.com/docs/en/hooks.md#permissiondenied) | C2 relies on `PermissionDenied` to clear `needs_you(permission)`. A human "No" in the TUI leaves the chip up until `PostToolUse`/`Stop`/the next prompt | Also clear on `Interrupt` and on `UserPromptSubmit`. Check live which event a human "No" produces |
| New `Notification` types: `elicitation_complete`, `elicitation_response`, `agent_needs_input`, `agent_completed`, `quota_auto_resume_*`, `plugin_notification`, `auth_storage_failure` | [hooks#notification](https://code.claude.com/docs/en/hooks.md#notification); quota types need 2.1.234 | `reducer.ts` `notificationSource()` matches regexes over type+message. `elicitation_complete`/`elicitation_response` match `/elicit/` and **add** `needs_you(elicitation)` after the dialog is resolved. `agent_needs_input` (a *background* session) matches `/input/` and flags the tab. `quota_auto_resume_stale` (Claude waits for Enter) is missed | Switch on exact `notification_type` values. Map `quota_auto_resume_stale` → `needs_you`. Ignore `agent_*`, `elicitation_complete`, `elicitation_response` |
| `SessionStart.source` now also `compact` (auto or manual compaction) and `fork` (`/branch`, `--fork-session`, `/fork`, backgrounding) | [hooks#sessionstart](https://code.claude.com/docs/en/hooks.md#sessionstart) | `events.ts` already accepts both. But `reducer.ts` turns **every** `SessionStart` into `idle` with `needsYou: []`, so auto-compaction mid-turn would show a working tab as idle, and wipe a pending chip | Ignore `SessionStart` with `source: "compact"` in the state machine; keep `PostCompact`. Live check (see Not verified) |
| `←` on an empty prompt **backgrounds the session and opens agent view**; `/bg`, `/fork` move or copy the conversation into a supervisor process | [agent-view](https://code.claude.com/docs/en/agent-view.md#quick-start) | Inside a tab's PTY, one keystroke can move the conversation out of our PTY into `~/.claude` supervisor processes. The tab then shows agent view, and `claude --resume <id>` on a running background conversation turns into `claude attach`, or exits 1 when config flags are passed ([sessions](https://code.claude.com/docs/en/sessions.md#resume-a-running-background-session)). F12/F13 resume and C2 binding assume one `claude` per PTY | Decide: spawn with `CLAUDE_CODE_DISABLE_AGENT_VIEW=1` ([env-vars](https://code.claude.com/docs/en/env-vars.md)), or support it explicitly (see opportunities). Live test what the supervisor inherits |
| Hook binding and MCP identity across a supervisor | derived from the two rows above; not verified | If the supervisor inherits `AUGDECK_SESSION`/`--plugin-dir`, `ui_*` calls from a background copy carry the tab's `x-augdeck-session` and render panels in that tab. C3 has no pid check, unlike C2 1.4.0 | Live test first; if confirmed, strip `AUGDECK_SESSION` for non-tab processes, or add an ownership check to C3 |
| MCP v1 client removed; v2 client probes servers for 2026-07-28 | CL 2.1.323 (v1 removed), CL 2.1.274/2.1.292 (defaults); [mcp#mcp-client-runtimes](https://code.claude.com/docs/en/mcp.md#mcp-client-runtimes) | `packages/daemon/src/mcp/index.ts` (SDK 1.30.0, `sessionIdGenerator`, transports keyed by `mcp-session-id`) answers a non-`initialize` POST with 400. Works today on the legacy fallback. Upgrading the daemon to MCP SDK 2.0 would negotiate a revision with **no** `Mcp-Session-Id`, no `initialize`, no `ping` | No action now. Before any SDK 2 bump: drop the per-session transport map, keep `x-augdeck-session` (still a plain header), keep progress on the response stream. `MCP_PROTOCOL_NEGOTIATION=legacy` is the escape hatch |
| HTTP MCP servers get 60 s to **start** answering each request unless `MCP_TIMEOUT` or a per-server `timeout` is raised | [mcp#time-limits-on-mcp-tool-calls](https://code.claude.com/docs/en/mcp.md#time-limits-on-mcp-tool-calls) | `ui_ask` blocks for minutes. It is safe only while our transport opens the SSE response at once (the SDK default) and sends progress every 30 s | Keep SSE responses. Never switch to JSON response mode. Don't add a per-server `timeout` (it "caps the whole call, even while the server reports progress") |
| `CLAUDE_CODE_MESSAGING_SOCKET`/`_TOKEN` and `CLAUDE_JOB_DIR` exported to child processes | [cross-session-messaging](https://code.claude.com/docs/en/cross-session-messaging.md#the-sessions-inbox-socket), [agent-view](https://code.claude.com/docs/en/agent-view.md#where-state-is-stored) | `pty/manager.ts` `PARENT_SESSION_ENV` strips seven `CLAUDE*` markers but not these. A daemon started from inside a Claude session hands its parent's inbox socket to every tab | Add them to `PARENT_SESSION_ENV` |
| Transcripts age out after 30 days (`cleanupPeriodDays`) | [sessions#where-transcripts-are-stored](https://code.claude.com/docs/en/sessions.md#where-transcripts-are-stored) | Parked tabs (F13) older than the retention lose `--resume` ("No conversation found") | Show transcript age on parked tabs; warn near 30 days. Not new, but it hurts multi-day parking |

## "Verified facts" revisited

| Fact in `01-ARCHITECTURE.md` (2.1.220) | Still true? | Evidence |
|---|---|---|
| `MCP_TOOL_TIMEOUT` default ~28h; idle timeout 5 min on HTTP (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`) | **Yes, with a caveat** | [mcp#time-limits](https://code.claude.com/docs/en/mcp.md#time-limits-on-mcp-tool-calls): ~28h, idle 5 min on HTTP. New: a 60 s per-request *start* timer on HTTP ([env-vars `MCP_TOOL_TIMEOUT`](https://code.claude.com/docs/en/env-vars.md)) |
| Tool call >2 min goes to background (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`) | **Yes** | default 120000 ([env-vars](https://code.claude.com/docs/en/env-vars.md)). Not for subagent calls or `-p`, and not while an elicitation dialog is open ([mcp#automatic-backgrounding](https://code.claude.com/docs/en/mcp.md#automatic-backgrounding-of-long-tool-calls)). Code Mode calls wait up to 10 min |
| Plugins bundle hooks + skills + MCP servers + commands | **Yes, and much more** | `claude plugin init --help`: `--with skills, agents, hooks, mcp, lsp, output-style, channel`. Manifest also has `workflows`, `experimental.monitors/themes/evals`, `engines`, `dependencies`, `userConfig` ([manifest-reference](https://code.claude.com/docs/en/plugins/manifest-reference.md)). Plus **mods** ([mods overview](https://code.claude.com/docs/en/plugins/mods/overview.md)) |
| Hook list = SessionStart/End … MessageDisplay | **Yes, incomplete** | All listed events still exist. New since 2.1.220 (per changelog): `PreModelSwitch`/`PostModelSwitch` (CL 2.1.251), `PreSkillShellCommand` (CL 2.1.332), `Interrupt` (CL 2.1.335). Also in the reference, version not pinned here: `Setup`, `UserPromptExpansion`, `PostToolBatch`, `TeammateIdle`, `InstructionsLoaded`, `ConfigChange`, `CwdChanged`, `DirectoryAdded`, `FileChanged`, `WorktreeCreate/Remove` ([hooks](https://code.claude.com/docs/en/hooks.md#hook-lifecycle)). "Deterministic without parsing output" fails for `Stop`-on-interrupt and for the dead `Task*` events (see above) |
| `SessionStart` gives `session_id`, `transcript_path`, `source` (startup/resume/clear) | **Partly**: `source` also `compact`, `fork` | [hooks#sessionstart](https://code.claude.com/docs/en/hooks.md#sessionstart). Also `model`, `agent_type`, `session_title`, and on resume/fork `seconds_since_last_response`, `context_tokens`, `prompt_cache_likely_expired`, `estimated_cache_write_usd` (2.1.251+) |
| MCP server `instructions` injected, truncated at 2KB | **No: now 4,096 characters** | CL 2.1.296. Configurable with `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` (CL 2.1.280) ([mcp](https://code.claude.com/docs/en/mcp.md#change-the-description-length-limits)) |
| `tools/listChanged` supported (v2.1.210+) | **Yes** | [mcp#dynamic-tool-updates](https://code.claude.com/docs/en/mcp.md#dynamic-tool-updates). On 2026-07-28 servers it goes through a held-open stream with reopen limits |
| TUI does **not** render MCP Apps `ui://` | **Still true as far as the docs say** | No doc describes `ui://` rendering in the TUI. CL 2.1.281 hides MCP Apps UI resources from resource lists. But mods can now draw panes, buttons and inputs in the TUI ([mods/interface](https://code.claude.com/docs/en/plugins/mods/interface.md)), so "the terminal has no UI surface" no longer holds |
| Named sessions, `--resume`, `-c`; transcripts under `~/.claude/projects/<slug>/` | **Yes, with new semantics** | `<project>` slug truncated at 200 chars + hash; format "internal … changes between versions"; 30-day retention; `--resume <transcript-path>` accepted; `--resume` of a running background session attaches instead ([sessions](https://code.claude.com/docs/en/sessions.md)) |
| Plugin MCP tools are `mcp__plugin_augdeck_augdeck__*` (C3) | **Yes** | Scoped name `plugin:<plugin>:<server>` ([hooks `mcp_tool`](https://code.claude.com/docs/en/hooks.md)); CL 2.1.325 made `mcp__plugin_*_` rules case-insensitive |
| `CLAUDE_PID` exported to hooks (C2 1.4.0) | **Yes** | "Requires Claude Code v2.1.214 or later" ([env-vars](https://code.claude.com/docs/en/env-vars.md)) |

## What is new per integration surface

### Hooks

- **Handler types**: `command`, `http`, `mcp_tool`, `prompt`, `agent`; fields `if`, `once`, `async`, `asyncRewake`, `shell`,
  exec-form `args`, `onFailure: "continue"|"block"` (CL 2.1.295; `mcp_tool` CL 2.1.328)
  ([hooks#hook-handler-fields](https://code.claude.com/docs/en/hooks.md#hook-handler-fields)).
  *Today:* one POSIX/`cmd` shim per event, which pays a process spawn every time (C2 changelog: 10 ms shell, 40 ms node).
  *Opportunity:* `type: "http"` posts the same JSON straight to `127.0.0.1:${AUGDECK_PORT}/hooks/<Event>`, with headers
  interpolated from allowed env vars (`allowedEnvVars`). Connection failure or non-2xx is a non-blocking error
  ([hooks#http-response-handling](https://code.claude.com/docs/en/hooks.md#http-response-handling)). That fits C2's
  "never block" and removes the Windows spawn cost. Open question: whether `${CLAUDE_PID}` resolves there (see Not verified).
- **Timeouts**: the default for command/http hooks is 600 s; `SessionEnd` hooks share 1.5 s
  ([hooks#timeouts](https://code.claude.com/docs/en/hooks.md#timeouts)). *Today:* `timeout: 5` plus a 2 s curl cap; fine.
- **Common input fields** now include `prompt_id`, `scratchpad_dir` (2.1.257+), `permission_mode`, `effort`, `agent_id`,
  `agent_type` ([hooks#common-input-fields](https://code.claude.com/docs/en/hooks.md#common-input-fields)).
  *Opportunity:* show the permission mode and effort per tab; attribute events to subagents and teammates via `agent_id`.
- **`Stop`/`SubagentStop`** carry `last_assistant_message`, `background_tasks`, `session_crons`
  ([hooks#stop](https://code.claude.com/docs/en/hooks.md#stop)). *Today:* preview from `MessageDisplay`; bgTasks from
  `Task*`. *Opportunity:* exact final text without touching the transcript, and a real
  background-work count.
- **Outputs Claude Code reads**: `terminalSequence` (OSC 0/1/2/9/99/777 on our behalf), `systemMessage`, and on
  `SessionStart` also `sessionTitle`, `watchPaths`, `reloadSkills`, `initialUserMessage` (`-p` only)
  ([hooks#sessionstart-decision-control](https://code.claude.com/docs/en/hooks.md#sessionstart-decision-control)).
  *Today:* the shim echoes `additionalContext` only. *Opportunity:* `sessionTitle` = the tab name, so the name shows in
  `/resume`, agent view and Remote Control.
- **New events of interest**: `Interrupt` (fix above), `PostModelSwitch` (`from_model`/`to_model`) for a model badge,
  `CwdChanged` for the tab cwd and git panel, `PostToolBatch`, `TeammateIdle`, `ConfigChange`.
- **Decision semantics tightened**: `updatedInput` validated like Claude's own input (CL 2.1.300); `"decision": "block"`
  holds in more cases (CL 2.1.326). *Today:* the daemon never denies, so nothing to change.

### Plugins and mods

- **Mods** ([overview](https://code.claude.com/docs/en/plugins/mods/overview.md),
  [API](https://code.claude.com/docs/en/plugins/mods/api.md), [events](https://code.claude.com/docs/en/plugins/mods/events.md),
  [interface](https://code.claude.com/docs/en/plugins/mods/interface.md), types at
  [`mods/types/claude-code.d.ts`](https://github.com/anthropics/claude-code/blob/main/mods/types/claude-code.d.ts)):
  a plugin with `hooks/hooks.json` pointing at a JS/TS module whose `register(on)` handles events in-process.
  - On by default in the terminal from 2.1.287 and in Desktop from 2.1.286. Off via `disableAllHooks`, `--safe-mode`,
    `--bare`, or org `allowManagedModsOnly`.
  - Runs in: the CLI and the Desktop Code tab, and the VS Code panel; in `-p`/SDK too, but without drawing.
  - Events (from the `.d.ts`): `session.state` (busy/waiting/idle, CL 2.1.333), `session.load` (veto `/resume`,
    `/clear`, `/branch`, `/rewind`, CL 2.1.333), `turn.start/step/complete/abort`, `tool.call/check`, `prompt.submit`,
    `prompt.fill`, `session.receive/send`, `ui.render`, `ui.key`, `agent.spawn`, …
  - API namespaces: `$.http.fetch`, `$.fs`, `$.process`, `$.store`, `$.session.messages()`, `$.session.usage()` (context
    window use and plan limits), `$.session.send({to:{sessionId}})`, `$.mcp.call`, `$.ui.open/toast/notify/status`.
  - Render sites: `Pane` (sidebar beside the transcript in a wide fullscreen terminal), `AbovePrompt`, `BesidePrompt`,
    `ToolUse`, `Spinner`, `AgentRow`, …
  - Built-in mods visible in `/plugin` → Built-in: `cc-plugin-diff` (`/diff` pane), `cc-plugin-easel` (charts under MCP
    results), `cc-plugin-sec-default` (guard).

  *Today:* none. The plugin is hooks shim + skills + `.mcp.json`. *Opportunity:* see the ranked list (a "augdeck mod").
  *Cost:* a mod is unsandboxed code that runs as the user. Orgs can block it; the API surface changes often (dozens of
  mod entries per release).
- **Monitors**: `monitors/monitors.json`, a background command whose stdout "reaches Claude as notifications"; interactive
  sessions only ([components#monitors](https://code.claude.com/docs/en/plugins/components.md#monitors)).
  *Opportunity:* daemon → model push without typing into the PTY.
- **Channels** (research preview): an MCP server with `capabilities.experimental['claude/channel']` pushes
  `notifications/claude/channel` into the session. With `claude/channel/permission` it also receives
  `notifications/claude/channel/permission_request` and can answer tool approvals in parallel with the TUI dialog
  ([channels-reference](https://code.claude.com/docs/en/channels-reference.md#relay-permission-prompts)).
  Gated: `--channels plugin:<name>@<marketplace>` with an Anthropic/org allowlist, or
  `--dangerously-load-development-channels`; neither flag is in `claude --help`
  ([channels#research-preview](https://code.claude.com/docs/en/channels.md#research-preview)). A channel server that
  negotiates 2026-07-28 is not registered ([mcp](https://code.claude.com/docs/en/mcp.md#mcp-client-runtimes)).
- **Manifest**: `engines.claude-code` semver range (2.1.323+), `network.hosts` (2.1.328+), `dependencies`, `userConfig`
  ([manifest-reference](https://code.claude.com/docs/en/plugins/manifest-reference.md)). *Opportunity:* pin
  `>=2.1.335` so an old `claude` fails loudly instead of silently missing `Interrupt`.
- **Loading**: `--plugin-dir` takes a folder of plugins (CL 2.1.265) or a `.zip`; `--plugin-url` fetches a zip
  (`claude --help`). `claude plugin validate`, `plugin details` (token cost), `plugin eval`, `plugin test` (mods)
  exist locally (`claude plugin --help`).

### MCP

- **Client runtimes**: v2 runtime (MCP TS SDK 2.0) probes HTTP/stdio servers for **2026-07-28** and falls back to the
  earlier handshake. `MCP_SDK_GENERATION`, `MCP_PROTOCOL_NEGOTIATION=legacy|auto`
  ([mcp#mcp-client-runtimes](https://code.claude.com/docs/en/mcp.md#mcp-client-runtimes)).
- **2026-07-28 revision** ([spec changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)):
  - removes `Mcp-Session-Id`, `initialize` and `ping`; every request carries version and capabilities in `_meta`;
  - `server/discover` is mandatory;
  - `subscriptions/listen` replaces the GET stream; SSE resumability is gone;
  - Multi Round-Trip Requests replace server→client `elicitation/create`;
  - tasks move to the `io.modelcontextprotocol/tasks` extension;
  - `Mcp-Method`/`Mcp-Name` headers are required.

  *For us:* our session identity was always an app header, so it survives. What the revision would invalidate is our
  transport-per-`Mcp-Session-Id` map. Progress notifications still "flow on the response stream of the request they
  relate to", so the `ui_ask` keepalive keeps working.
- **MCP tasks** (2.1.304+): a long `tools/call` can be answered with a task; Claude keeps working and `/tasks` shows it
  ([mcp#mcp-tasks-that-run-on-the-server](https://code.claude.com/docs/en/mcp.md#mcp-tasks-that-run-on-the-server)).
  Requires the 2026-07-28 revision, so not available to our SDK‑1 server.
- **Elicitation**: URL-mode elicitation on 2026-07-28 connections (CL 2.1.281). *Today:* we deliberately don't use
  elicitation (coverage note); no change.
- **Apps**: MCP Apps views are documented for claude.ai chat
  ([mcp#mcp-tasks-for-server-authors](https://code.claude.com/docs/en/mcp.md#mcp-tasks-for-server-authors)), not for the
  TUI. *Today:* F17 hosts them ourselves; still the gap we fill.

### CLI flags and env for spawning (from `claude --help`, 2.1.341)

- New or relevant flags:
  - `--bg/--background`, `--fork-session`, `--session-id <uuid>`, `-n/--name`;
  - `--remote-control [name]`, `--cloud`, `--desktop`;
  - `--plugin-url`, `--settings <file-or-json>`, `--setting-sources`;
  - `--permission-mode` (`acceptEdits|auto|bypassPermissions|manual|dontAsk|plan`), `--effort`;
  - `--safe-mode`, `--restricted`, `--bare` (no OAuth: API key only);
  - `--system-prompt-snapshot`, `--exclude-dynamic-system-prompt-sections`.

  *Opportunity:* `--session-id <uuid>` lets the daemon choose the conversation id at spawn, which makes the C2
  "who owns this `SessionStart`" problem disappear for new tabs. `--settings '<json>'` is a per-tab settings layer (e.g.
  `disableAgentView`, `crossSessionInbound`).
- New subcommands: `agents [--json]`, `attach`, `logs`, `stop`, `respawn`, `rm`, `remote-control`, `purge`,
  `daemon status|logs|stop` ([agent-view#manage-sessions-from-the-shell](https://code.claude.com/docs/en/agent-view.md#manage-sessions-from-the-shell)).
- Env: `CLAUDE_CODE_DISABLE_AGENT_VIEW`, `CLAUDE_CODE_MESSAGING_SOCKET/_TOKEN`, `CLAUDE_JOB_DIR`,
  `CLAUDE_CODE_PROJECT_DIR_NAME` (2.1.234+), `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`, `CLAUDE_CODE_ENABLE_TODO_TOOLS`,
  `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` ([env-vars](https://code.claude.com/docs/en/env-vars.md)).
- Permission modes: "Manual" arrives in hooks as `"default"` ([hooks](https://code.claude.com/docs/en/hooks.md#common-input-fields)).

### Sessions, and what "threads" turns out to be

| Feature (doc name) | What it is | What a wrapper can observe or control |
|---|---|---|
| **Projects → threads** ([claude-projects](https://code.claude.com/docs/en/claude-projects.md)) | Public beta, claude.ai/code and Desktop. One coordinator conversation starts parallel "threads", which are cloud sessions or, on request, local sessions through Remote Control (2.1.302+). An Overview pane groups them: Waiting on you / Working / Ready for review | Nothing local except the thread you run on your machine: that is a normal session with your hooks and MCP ([#run-a-thread-on-your-own-computer](https://code.claude.com/docs/en/claude-projects.md#run-a-thread-on-your-own-computer)). No CLI or API for the coordinator was found |
| **Agent view / background sessions** ([agent-view](https://code.claude.com/docs/en/agent-view.md), research preview) | `claude agents` dispatches and monitors sessions run by a **supervisor** process. States: working, needs input, idle, completed, failed, stopped. Idle processes are reaped after ~1h and resume on reply | `claude agents --json [--all] [--cwd]` is "the supported way to read session state from outside Claude Code". Entries have `pid`, `status` (`busy/waiting/idle`), `waitingFor`, `state`, `sessionId`, `name`, for interactive **and** background sessions (verified locally). Do not read `~/.claude/jobs/*` |
| **`/fork`, `/branch`, `--fork-session`** ([sessions#branch-a-session](https://code.claude.com/docs/en/sessions.md#branch-a-session)) | `/branch` copies the transcript and switches the **same process** to the copy. `/fork` copies into a new background session | `SessionStart` with `source: "fork"`, a new `session_id`; same pid for `/branch` |
| **Cross-session messaging** ([cross-session-messaging](https://code.claude.com/docs/en/cross-session-messaging.md), 2.1.224+) | Built-in `ListAgents`/`SendMessage` tools. Each session binds an inbox socket. Inbound is policed by `crossSessionInbound` (`accept/hold/refuse`) | `CLAUDE_CODE_MESSAGING_SOCKET` + `_TOKEN` are exported to hooks **before** `SessionStart`; a hook or child can post into its own session |
| **Subagents, forked subagents, agent teams** ([agents](https://code.claude.com/docs/en/agents.md)) | Teams: experimental, `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`; in-process or split panes (tmux/iTerm2 only) | `SubagentStart/Stop`, `TeammateIdle`, `agent_id` on events |
| **Side chats `/btw`** | A question beside the main thread, not added to it | No hook found |
| **Claude Tag (Slack) threads** | Claude in Slack; Slack threads | Not a local integration surface |

### Programmatic routes besides PTY + hooks

| Route | Better than PTY + hooks at | Cost |
|---|---|---|
| **Mod in our plugin** | In-process state (`session.state`, `turn.*`), usage, prompt fill/submit, slash commands that need no turn, TUI drawing; no process per event | JS/TS module to maintain against a fast-moving API; orgs can disable mods; unsandboxed; TUI-only drawing |
| **`claude agents --json`** | Supported read of every local session's live state, including sessions started outside AugDeck | Polling (decision 14 says zero polling: use it only on boot/focus); research preview |
| **Inbox socket** | Deliver text into a session as a peer message, no PTY keystrokes | Subject to `crossSessionInbound` and hold rules. A message from the daemon is not an "own child", so it may be held. Text only |
| **Channels** | Push events, plus **answer permission prompts** from our UI | Research preview; needs `--channels` + allowlist or the dangerous dev flag; legacy handshake only |
| **Headless `-p --input-format stream-json --output-format stream-json`** (+ `--include-hook-events`, `--permission-prompts host`, `--replay-user-messages`) | Structured events, programmatic permission answers, no screen scraping ([headless](https://code.claude.com/docs/en/headless.md)) | **Loses the real TUI**, which is the product thesis. `--bare` forbids OAuth |
| **Agent SDK (TS/Python)** | Same as headless, plus `listSessions()`/`getSessionMessages()` to read local sessions without parsing JSONL ([agent-sdk/sessions](https://code.claude.com/docs/en/agent-sdk/sessions.md)) | Loses the TUI. Third parties may not offer claude.ai login ([agent-sdk/overview](https://code.claude.com/docs/en/agent-sdk/overview.md)), so users would move to API-key billing |
| **Remote Control** (`--remote-control`, `claude remote-control`) | Phone and browser access to a tab's session; local Project threads | Needs claude.ai sign-in; an org must enable it. It is Anthropic's UI, not ours |
| **Status line command** | `context_window.used_percentage`, `cost.total_cost_usd`, `rate_limits.*` per session ([statusline](https://code.claude.com/docs/en/statusline.md#available-data)) | Passing one via `--settings` replaces the user's own status line |
| **OSC 7501 Program Status Protocol** (2.1.295+) | Working / waiting / done reported by the TUI itself into the terminal stream we already parse ([terminal-config](https://code.claude.com/docs/en/terminal-config.md#see-session-status-in-your-terminal)) | Protocol spec not found in primary sources; our xterm would have to advertise support |
| IDE protocol (`--ide`, `~/.claude/ide`) | n/a | No official documentation found; don't build on it |

## Ranked opportunities

### Improves what already exists

| # | Idea | What it enables | Effort | Depends on | Risk |
|---|---|---|---|---|---|
| 1 | Subscribe to `Interrupt`; clear `needs_you(permission)` on `Interrupt`/`UserPromptSubmit` | Fleet sidebar stops showing `working` after Esc or a human "No" | S | C2/C4 bump; `hooks.json` | Low |
| 2 | Classify `Notification` by exact `notification_type`; add `quota_auto_resume_stale` → `needs_you` | No phantom elicitation chips; usage-limit waits show up | S | C4 | Low |
| 3 | Ignore `SessionStart(source:"compact")` in `reducer.ts` | Working tabs stay working through auto-compaction | S | live check | Low |
| 4 | Replace `Task*` bgTasks and the `TodoWrite` mirror with `SubagentStart/Stop` + `Stop.background_tasks` | Background-work badge that works on current models | S | C2 bump | Low |
| 5 | Decide the agent-view policy per tab: `CLAUDE_CODE_DISABLE_AGENT_VIEW=1` at spawn, or adopt it (#B) | No conversation silently leaving its PTY | S (disable) | product decision | Disabling hides a native feature from users |
| 6 | `SessionStart` reply adds `sessionTitle` = tab name | The name follows the conversation into `/resume`, agent view, Remote Control | S | C2 1.1.0 reply mode | Overwrites a name the user chose; check `session_title` first |
| 7 | Spawn new tabs with `--session-id <uuid>` | The daemon knows the conversation id before the first hook; simpler C2 binding | S | `pty/manager.ts`, C2 | Low |
| 8 | Move fire-and-forget events to `type: "http"` hooks; keep the command shim for `SessionStart`/`UserPromptSubmit`/`PreToolUse` | No process spawn per event; big win on Windows | M | C2 2.0 | Losing `x-augdeck-claude-pid` on HTTP events |
| 9 | Use `claude agents --json` on daemon boot and window focus | Reconcile tab state after sleep or crash; list sessions not in a tab (F33 import) | S | none | Research-preview CLI |
| 10 | Use the 4,096-char `instructions` budget | Room for the skill trigger and deferred-tool hint | S | C3 bump | Token cost per session |
| 11 | `plugin.json` `engines: {"claude-code": ">=2.1.335"}` | Old `claude` fails loudly | S | none | Users on `stable` (2.1.332) are refused; pick the floor deliberately |
| 13 | Show `permission_mode`, `effort`, the model (`PostModelSwitch`) and the cwd (`CwdChanged`) per tab | Richer tab and fleet rows at zero token cost | S | C1/C4 fields | Low |
| 14 | Add messaging/job env vars to `PARENT_SESSION_ENV` | No inbox crosstalk when the daemon runs under Claude | S | none | Low |
| 15 | Plan the MCP SDK 2 migration (stateless) | Tasks extension, `subscriptions/listen`; future-proof | L | spec 2026-07-28 | Channels and the keepalive must be re-tested |

### New features

| # | Idea | What it enables | Effort | Depends on | Risk |
|---|---|---|---|---|---|
| A | **AugDeck mod** inside `plugin/`: forward `session.state`, `turn.*` and `$.session.usage()` to the daemon with `$.http.fetch`; `/augdeck …` commands handled with no turn | Exact busy/waiting/idle; a context % and plan-limit panel (F16) without `ps`; fewer hooks | M | mods on (default) | API churn; org `allowManagedModsOnly`; 127.0.0.1 under sandbox (verify) |
| B | **Background-agents lane** in the fleet sidebar from `claude agents --json`; "open in tab" = `claude attach <id>` in a PTY | Covers `←`/`/bg`/`/fork` instead of fighting it; one place for every session on the machine | M | #5 decision | Supervisor and attach semantics are research preview |
| C | **Answerable permission chip**: taskbar Allow/Deny that resolves the real prompt, via a channel permission relay (or a mod `tool.check` hook) | The taskbar answers, not just mirrors (coverage note: "v1 mirror mode") | M | channel allowlist or dev flag; or mods | Research-preview gate makes it unshippable as a channel; the mod route is the realistic one |
| D | **Operator → model without PTY typing**: panel actions (`on_action: prefill/ask`) and `ui_ask` follow-ups via mod `prompt.fill`/`prompt.submit`, an inbox-socket message, or a plugin monitor | Removes PTY injection races (typing into a busy TUI) | M | A, or the socket path from `SessionStart` | Inbox hold rules; monitors only in interactive sessions |
| E | **"Fork tab"** action: new tab = `claude --resume <id> --fork-session` | Try two approaches side by side from one conversation | S | C1 message | Low |
| F | **Remote Control toggle per tab** (`--remote-control <tab name>`) | Phone access; lets a tab serve as a local Project thread | S | claude.ai sign-in, org setting | Shows Anthropic's UI, not ours |
| G | **Tab status from OSC 7501** as a second state source next to hooks | State even when hooks fail or a plugin is disabled | M | protocol spec | Spec not found yet |
| H | **Native TUI pane mirror** (mod `Pane`) showing the active AugDeck panel title and a link back | Users in plain terminals see that AugDeck has something for them | M | A | Duplicates our own UI |

## Overlap

Said plainly: since 2.1.220 Claude Code has shipped, natively, most of what the fleet sidebar and part of what the panels sell.

- **Agent view** is a fleet view inside Claude Code: per-session state (working / needs input / idle / completed / failed),
  peek-and-reply, attach/detach, OS notifications when a session needs input or finishes, a `← N agents` waiting count in
  every session's footer, and automatic reaping of idle processes with resume on reply. That last one is our F13 parking.
- **Desktop app Code tab**: parallel sessions with split view; a draggable pane layout (chat, diff, terminal, browser,
  files, plan, tasks, subagent) with pop-out windows; OS notification on finish; side chats; cross-session list and
  messaging ([desktop](https://code.claude.com/docs/en/desktop.md#arrange-your-workspace)). It is a GUI, not the TUI;
  that is our remaining difference.
- **Mods** put panes, a band above the prompt, buttons and inputs **inside the TUI**. The built-in `/diff` pane covers
  part of our git/diff panels; `cc-plugin-easel` auto-charts MCP results. The thesis "the terminal has no render surface"
  is now only true for HTML/`ui://`.
- **OSC 7501**: any terminal that implements it shows per-tab working/waiting/done, with nothing to install.
- **Cross-session messaging** gives Claude itself the "pass this to the other session" workflow our taskbar hoped to own.
- **Remote Control + mobile** covers "check on my sessions away from the desk", an explicit non-goal for us.
- **Projects** has an Overview pane with *Waiting on you / Working / Ready for review*, the same shape as our decision
  taskbar, in the cloud.
- Worktree per session (`-w`, `--tmux`; agent view isolates edits by default) covers the "worktrees per tab" item in the
  coverage note.

What stays ours: the real TUI in tabs next to rich panels the agent declares (mermaid, diff, apps/iframes, `ui_ask`
buttons), one cross-session taskbar, and an MCP Apps host for the terminal.

## Policy and branding constraints

- **Unmodified binary; the user's own auth.** Running Claude Code inside a product requires that "the Claude Code binary
  must not be modified", that no built-in auth method be removed, and that each end user authenticates with their own
  key or subscription ([legal-and-compliance](https://code.claude.com/docs/en/legal-and-compliance.md)). AugDeck spawns the
  user's installed `claude`, which fits. Bundling the binary inside the app would bring in the Commercial Terms
  condition quoted there.
- **No claude.ai login in our app.** "Anthropic does not permit third-party developers to offer Claude.ai login into their
  own applications … developers may not collect, store, or intermediate Claude.ai credentials or session tokens." The
  carve-out: users may sign in to the unmodified binary with their own subscription. So any move to the Agent SDK or
  headless as the engine pushes users to API-key billing ([agent-sdk/overview](https://code.claude.com/docs/en/agent-sdk/overview.md)).
- **Naming.** We may say, in plain text, that the product "runs Claude Code". We may not use "Claude Code"/"Anthropic" in
  the product, feature or company name or logo, or imply endorsement. For SDK-based products, "Claude Code" and
  "Claude Code Agent" are not permitted, nor ASCII art that mimics Claude Code ([legal](https://code.claude.com/docs/en/legal-and-compliance.md),
  [agent-sdk branding](https://code.claude.com/docs/en/agent-sdk/overview.md#branding-guidelines)). "AugDeck" is fine;
  check marketing copy and icons.
- **Usage.** Advertised Pro/Max/Ultra limits "assume ordinary, individual usage of Claude Code and the Agent SDK"
  ([legal](https://code.claude.com/docs/en/legal-and-compliance.md)). Agent view's docs say ten parallel sessions use
  quota about ten times as fast. Worth stating in onboarding for an 8–10-session product.
- **Distribution of our plugin/mod.** Mods are unsandboxed code. Orgs can restrict them (`allowManagedModsOnly`,
  sec-default guard) ([mods/admin](https://code.claude.com/docs/en/plugins/mods/admin.md)). Channels are allowlisted
  during the preview.

## Not verified

These need a primary source or a live test. Some answers would change the tables above.

1. **Supervisor inheritance.** When `←`, `/bg` or `/fork` is used inside an AugDeck tab, does the supervisor or the
   background session inherit `AUGDECK_SESSION`, `--plugin-dir` and the augdeck MCP header? If yes, panels from a
   background copy land in the tab (C3 has no pid check).
2. **Resume after backgrounding.** What does `claude --resume <id> --plugin-dir …` (F12/F13) do when that conversation
   now runs in the background: attach, or exit 1 ("flags that configure the session")? Is `--plugin-dir` such a flag?
3. **Human "No".** Which hook fires when a human answers "No" in a permission dialog: `Interrupt`, `Stop`, or none?
4. **Auto-compaction.** Does auto-compaction mid-turn really emit `SessionStart(source:"compact")` while the turn
   continues, and what does the tab show?
5. **HTTP hooks and the pid header.** Does `${CLAUDE_PID}` resolve in an HTTP hook header? `CLAUDE_PID` is documented
   only for spawned subprocesses, so probably not.
6. **Probe cost.** How does the v2 client probe our SDK‑1.30 server for 2026-07-28 (`server/discover`?), and does our
   400 response add latency or log noise on every connect? `~/.claude/debug` held no augdeck entries to check.
7. **60 s start timer.** Confirm `ui_ask` past 60 s never trips the per-request start timer (our SSE response must start
   immediately).
8. **OSC 7501.** The spec and the capability handshake were not found in primary sources.
9. **Mods and loopback.** Whether a mod's `$.http.fetch` to `127.0.0.1` works with the Bash sandbox on and under
   `cc-plugin-sec-default`.
10. **Inbox socket.** Whether an inbox-socket message from the daemon (not an own child) is delivered or held in the
    default `crossSessionInbound` and in `bypassPermissions`.
11. **Hot reload.** Whether plugin `hooks.json` edits now hot-reload (CL 2.1.289 mentions "hot reload for a symlinked
    `--plugin-dir`"). `plugin/README.md` says they don't.
12. **Versions.** When the hook events `Setup`, `UserPromptExpansion`, `PostToolBatch`, `TeammateIdle`,
    `InstructionsLoaded`, `ConfigChange`, `CwdChanged`, `DirectoryAdded`, `FileChanged` and `WorktreeCreate/Remove`
    were introduced; the changelog grep since 2.1.220 did not show them, so they may predate it. Also when the
    `SessionStart` sources `compact` and `fork` appeared.
13. **`ui://` in the TUI.** No doc claims it renders; not checked live in 2.1.341.
14. **Todo tools.** The effect of `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` on Opus 5.5's behaviour, if we chose to re-enable
    the tools for the `todos` mirror.
15. **"Threads".** If the owner meant something else (for example a Desktop "side chat" or a forked subagent), it is
    listed in the sessions table. No CLI command or flag named "thread" exists in `claude --help` 2.1.341.
