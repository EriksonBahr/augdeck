# STATUS — orchestrator dashboard

Updated on every merge/gate. Source of truth about what is done, what was decided and
which contract deviations were approved.

## Now (2026-12-28)

Work happens on `main`. Sections further down that describe a removed feature are history.

**Surface**

- Install: the desktop app (`packages/desktop`, Electron 45, ad-hoc signed), or from source.
- MCP tools (7): `ui_panel_upsert`, `ui_app_upsert`, `ui_app_state`, `ui_canvas_open`,
  `ui_panel_remove`, `ui_status`, `ui_feedback`. An eighth, `ui_glossary`, on the F49 branch.
- Contracts: C1 3.6.0 · C2 2.2.0 · C3 4.5.0 · C4 3.2.0 · C5 3.0.0 · C6 5.5.0. On the F49 branch:
  C1 3.7.0 · C3 4.6.0 · C5 3.1.0.
- Home: `AUGDECK_HOME`; else `~/.augdeck`; else `~/.cockpit` in place when only it holds a
  `state.db`. Nothing moves between homes.
- Feedback: `ui_feedback` → local outbox → prefilled GitHub issue link (F35).
- macOS app menu: **Open at Login**, off by default.
- Unsigned macOS and Windows builds check the public release list at start and every 6 h; a newer
  release (pre-releases count) → one notification, and on macOS "Download AugDeck <version>…" in
  the app menu (F34). Chosen over `electron-updater`: its GitHub provider resolves
  `/releases/latest`, which skips pre-releases.
- Builds that auto-update (Linux; signed macOS and Windows) accept pre-releases. Not verified on
  a Linux machine.
- Permission prompts: on, as Claude Code ships. `AUGDECK_SKIP_PERMISSIONS=1` or the app's
  `--skip-permissions` starts sessions with `--dangerously-skip-permissions` (the default until
  `v0.9.0`).
- Licence: MIT.

**Terminal glossary, not released** (F49)

- On the branch `f49/terminal-glossary`; not merged.
- A session declares what the labels it coined stand for (`ui_glossary`); the terminal marks each
  one with a dotted underline and shows the meaning while the pointer rests on it.
- Kept per session in `sessions/<sid>/glossary.json`; archived sessions keep theirs.
- The marks are a layer of the feature's own over the terminal, not xterm decorations (spec, "Cost").
- Not built: meanings read from the task list. The `TodoWrite` mirror carries no id, and a
  tracker's id is not in any hook; the session declares those as any other label.
- Full run on the branch: 104 files, 1491 unit tests passed, 1 skipped; `pnpm e2e` 79 passed, 1
  failed in 20 minutes. The failure was the `@generative` approval panel, a view that called
  `useState` outside a component; it passed alone afterwards. `@glossary` passed 3 runs of 3.
- With the real `claude`: 20 labels in a long streamed answer with a table, one split by a line
  break, all marked on their cells; no flicker while the session worked.
- Human checks open: the underline and the tooltip on the WebGL renderer in the desktop app (the
  end-to-end run uses the DOM renderer); selecting text across a mark; whether a 1 px dotted line
  in `--text-muted` is visible enough.
- Declaring without being told to, measured 2026-12-28 with two ordinary prompt pairs about this
  repo (none names a label or the tool), counting only sessions whose answers cited a label:
  - First wording ("a label the answer uses without restating it"): 0 of 5 declared (Fable 5.2
    0 of 1, Sonnet 5.6 0 of 2, Opus 5.6 0 of 2).
  - Wording that declares when the label is coined, long form: 3 of 4 (Fable 2 of 2, Sonnet 1 of
    1, Opus 0 of 1).
  - The same rule cut to the current size: 1 of 1 (Fable). Opus cited no label in its two
    sessions, so the short form is not measured on Opus.
- Does the glossary make a session coin labels? Not seen. Same prompts on the `main` build (no
  glossary) against the current wording, Fable and Opus, 4 sessions each: 2 of 4 cited labels
  without the glossary (11 citations), 1 of 4 with it (16 citations, all 6 labels declared).
  Small samples; the list-of-risks prompt draws "item N" with or without the tool.
- What the session pays for the glossary: instructions line 155 bytes (every session), skill
  section 311 bytes (when the skill is read), tool description 570 characters (when the tool is
  loaded, capped at 600 by a test).
- A declared "perda 1" is not marked where the answer writes "perdas 1 e 2".
- F48 (`f48/panel-side-chat`, not merged) bumps the same contracts to the same versions: the
  second of the two to merge renumbers.

**Import of open sessions, `v0.12.0`** (F47)

- The empty window lists the Claude Code sessions open in other terminals beside **New session**, with
  a sash between; importing is `session.create { resume }`, the other process keeps running.
- Imported sessions are born parked, so twenty do not start twenty processes; two or more of one
  folder go into a group named after it.
- Human checks open: the sash and the first paint in the desktop app.
- No end-to-end scenario: it would list the developer's own sessions.
- Full run before `v0.12.0`: 100 files, 1430 unit tests passed, 1 skipped; `pnpm e2e` 78 passed, 1
  failed in 20 minutes; `e2e:desktop` 2 passed. The failure was the `@generative` dashboard, drawn as
  an `html` panel instead of a live one, a miss seen before; the panel set then passed 3 runs of 3.

**Canvas panel, `v0.11.0`** (F46)

| Part | What | State |
|---|---|---|
| design file | one HTML file, a `<template data-board>` per board, knobs, `#board` links; opened by path with `ui_canvas_open` | implemented |
| daemon | `canvas/`: reads the file, follows the session's `Write`/`Edit`/`MultiEdit` by hook, `canvas.save`, `canvas.send` | implemented |
| viewer | `kinds/canvas/`: pan and zoom, a caged frame per board, knobs, live patch that keeps a flow's place, comments with trail, save | implemented |
| toolbar | three zones (view, act, vary), zoom `−`/`+`, knobs of 2 or 3 options as segmented controls; `esc` closes from anywhere in the canvas | implemented |
| design folder | a folder of pages, one file a board, subfolders as section rows; stylesheets by `<link>`, read by the daemon; folder save; `canvas.list` / `canvas.open` and the **Designs** menu | implemented |
| skill | `augdeck-canvas`, routed from `augdeck`; `augdeck-canvas-kit` (`kit.css` and its class table) | implemented |

- The viewer never writes the design file; the agent is the editor.
- Full run before `v0.11.0`: 98 files, 1402 unit tests passed, 1 skipped; `pnpm e2e` 79 passed in
  20 minutes; `e2e:desktop` 2 passed.
- `@generative` gained three canvas requests (wireframe, onboarding, options); `wireframe` left
  the live-panel set, where a session now opens a canvas for it. Two runs of the set, before the
  two fixes below: wireframe 2/2, onboarding 1/2, options 1/2, dashboard 1/2, checklist 2/2,
  approval 2/2.
- Found by those requests and fixed: the cage forced `color-scheme` on `body`, so a theme knob
  using `light-dark()` changed nothing (also in `html` panels); a table's longest word widened a
  live panel past a narrow dock (the dashboard request then passed 4 of 4).
- Cost, measured once (`docs/notes/canvas-cost.md`): a three-board flow 2,031 output tokens and a
  3 KB file; two comments addressed in 1,010, by three edits and no read.
- Human checks open: pan, zoom and pinch on a trackpad; the feel of an edit landing; the canvas
  in the desktop app.
- Known, not fixed: zoomed far out, the titles of a lower row are drawn over the row above; choosing a
  design from the menu closes an expanded panel; expanding keeps the dock's camera until **Fit**; the pending list cuts the
  element's tag short; a picked element is not marked while its comment box is open.
- No web font or remote image in a board (the cage has no network); nothing shared between boards.

**Interface refresh, `v0.9.0`**

| Feature | What | State |
|---|---|---|
| F42 | one module owns colour and type (`packages/ui/src/theme/`): tokens, Inter and JetBrains Mono bundled, 13/12/11 px scale, amber only for `needs_you` | implemented |
| F43 | the app's icon and favicon, drawn from `packages/desktop/build/icon.svg` | implemented; Windows and Linux icons not looked at |
| F44 | window chrome (C6 5.1.0): 40 px tab strip that is the title bar on macOS, icon rails, docks draw their own headers, status bar, empty window | implemented; the macOS title bar is a human check |
| F45 | docks follow their content (C6 5.2.0): the context dock opens for a session with panels and closes for one without, the operator's toggle wins per session until a new panel arrives; collapsed rails count panels and sessions that need the operator | implemented; the terminal's re-fit on a session switch is a human check |

- Tests hold the theme: no raw colour or font outside the module, no text under 11 px, 4.5:1 contrast.
- Terminal at 1440 × 900 with both docks open: 100 × 48 before, 99 × 48 after, nothing over it.
- Human checks open: dragging by the strip and by the zen bar, the window controls against the
  first tab, full screen and back, the terminal's face on the WebGL renderer, the Dock icon.
- A focused terminal re-fits once its attach is answered: the dock opening on a session switch resized
  the host while the attach was in flight, and the terminal stayed cut under the dock.
- With the inset title bar the strip's context menu opens only from `+`; its items are palette actions.
- Full run before `v0.9.0`: `pnpm e2e` 68 passed in 17 minutes; `e2e:desktop` 2 passed.
- Full run before `v0.10.0`: `pnpm e2e` 69 passed in 17 minutes; `e2e:desktop` 2 passed.
- A light theme is specified in F42 and not shipped.

**Removed in `v0.9.0`**

| Removed | Why | State |
|---|---|---|
| decision taskbar (F09): bottom strip, permission, elicitation and stalled-tool chips, `leader d` | almost never shown with permission prompts skipped by default; a chip could only jump to the session; a better way to show who needs the operator is to be designed | released in `v0.9.0` |

- Still showing `needs_you`: the tab's ●, the fleet row and counter, the group tab count, the OS notification and the title counter.
- Nothing shows a tool running for more than 10 minutes any more; `activity.toolStartedAt` is still written (C4).

**Pre-publication cut** — each contract has one changelog entry with that title.

| Removed | Why | State |
|---|---|---|
| spoken summary (TTS proxy, `ui_speak`, `tldr`) | sent session content to a third party | committed |
| panel actions, runners (F20) | a panel button ran a shell command | committed |
| test panel, commit gate (F23) | one workflow's opinion built in | committed |
| named layouts (F18) | surface nobody needs | committed |
| login service (F26 autostart), script update (F28), daemon release archives | one way to install less | committed |

- Dead, kept in the schema: `panels.actions_json`, named `layouts` rows.
- A database that held a test panel shows it as a static panel after the upgrade; nothing cleans it.
- A login unit an earlier install wrote keeps starting what it points at until removed by hand.
- Release: `release.yml` runs the suite at the tag, then builds the desktop installers per OS.
- Suite: 89 files, 1170 passed, 1 skipped. The mermaid fallback test in `kinds.test.tsx` failed once in a
  full run on a loaded machine and passed alone three times.

**End to end**

- `e2e/`: 65 Gherkin scenarios on Playwright + playwright-bdd, against the built daemon and UI, with
  the real `claude`. Local only, never in CI. Strategy, tags and the impact table: `03-TESTING.md`.
- `gates/` is gone; what `m4` checked of features that still exist is now scenarios.
- Full run before `v0.8.0`: 66 passed, 1 failed, 16 minutes; `e2e:desktop` 2 passed. The failure
  was a `@generative` panel wider than a narrow dock (232 px in 212), as in the two runs before.
- `@generative` over 8 runs: checklist 8/8, approval 8/8, wireframe 5/8, dashboard 5/8. Six misses
  were horizontal overflow near 212 px; one drew an `html` panel instead of a live one.
- Seven bugs the scenarios found are fixed in `v0.8.0`; no `@fixme` is left:

  | Bug | Fix |
  |---|---|
  | parked in view lost its scrollback | a parked session's dying output is not streamed |
  | resumed in view kept a dead terminal | viewers outlive the process; a resume waits for a park in flight |
  | policy never parked after a turn | the idle notification counts only while `working` (C4 3.0.1) |
  | never-used session came back dead | no transcript: it starts fresh (C4 3.0.1) |
  | shutdown hung with a page connected | connections are cut; bounded at about 3 s |
  | work in flight lost at shutdown | accepted messages finish, new ones are refused (C1 3.2.1) |
  | session folder not checked | `bad_cwd`, `cwd_missing` (C1 3.2.1) |

**Publication**

- The public history starts at one signed commit of this tree.
- Commits are SSH-signed and carry a GitHub noreply address.
- `v0.8.0` is out as a pre-release, unsigned, after `v0.7.0`. `release.yml` was green on macOS,
  Windows and Linux; the release carries the installers and the updater manifests for the three.
- `v0.9.0` is out as a pre-release, unsigned. `release.yml` was green on the three systems; the
  release carries their installers and updater manifests. Its macOS zip matches the hash in
  `latest-mac.yml` and was opened on a temporary home: connected as 0.9.0, a new session drew a live
  terminal and answered a prompt, and after the app and daemon were stopped the tab came back with
  its conversation.
- The macOS build of `v0.8.0` was started on a temporary home: it answers as 0.8.0, serves the
  interface, and its daemon stopped in about 3 s with the window connected. No session was
  opened in it.
- `v0.10.0` is out as a pre-release, unsigned: permission prompts on by default, a requested
  report opens as an issue (F35), the release notice (F34), panels stored as `cockpit` (#8).
  The macOS job was cancelled unstarted for lack of a runner and passed on a rerun; the release
  carries the installers and updater manifests for the three systems.
- The macOS build of `v0.10.0` was started on a temporary home: it answers as 0.10.0, serves the
  interface, and its daemon logs a clean exit at once on SIGTERM. No session was opened in it.
  The release notice, its menu item and a report opening from the desktop app were not seen.
- `v0.11.0` is out as a pre-release, unsigned: the canvas panel (F46), its generative scenarios,
  a theme that uses `color-scheme` inside the cage, a live panel that no longer widens past a
  narrow dock. The release carries the installers and updater manifests for the three systems.
- The macOS build of `v0.11.0` was started on a temporary home: it answers as 0.11.0, serves the
  interface, starts a session's process, and `ui_canvas_open` on a folder of five pages answers
  with five boards. Its window was not looked at; the session took no turn; quitting with a
  session alive waits on the app's confirmation, so it was stopped by pid. Reopening on the same
  home was not tried.
- `v0.12.0` is out as a pre-release, unsigned: the import of open sessions (F47). The release
  carries the installers and updater manifests for the three systems.
- The macOS build of `v0.12.0` was started on a temporary home: it answers as 0.12.0, and a session
  created over the bus attaches with a live terminal (Claude's folder trust prompt). Stopped by pid
  and reopened on the same home, the session is back and its terminal starts again. Its window was
  not looked at; the session took no turn, so no conversation was carried across the reopen.
- Local commits need `-c user.email=<the noreply address>`; the machine's global email is private.

**Open**

- Human checks: Open at Login on an ad-hoc-signed build; the "Review on GitHub" click.
- Whether `@generative` stays in the default `pnpm e2e` (it fails about half the full runs), and the
  skill text for narrow docks.
- A diagram too large for the dock zooms and pans in its panel (F40); a `stack` panel zooms whole
  (F41), zoom and pan inside its diagram is undecided.
- Next in the release order: macOS signing and notarization, then Windows. Signing is deferred:
  there is no Apple Developer account yet, so auto-update stays off on macOS and Windows.
- Never exercised: an automatic update end to end, and the installers on Windows and Linux.
- Validated on macOS and Windows. The Linux installers have never been opened.
- Remote access through a proxy is refused by the origin guard; an allowlist is undecided.
- Code comparator (`proposals/P04-code-comparator.md`): F37 and F39 (review comments sent to the
  session) are done; the rest of the proposal is undecided.
- F22 was designed on the runner pool and needs a redesign before any work.
- Design-review refactors: one owner for the session lifecycle; one `focusSession` and one send
  path in the UI.
- Known limits of `v0.8.0`:
  - text already in a session's composer is submitted with a review (F39);
  - a session resumed from the fleet starts at 120×32 until a resize or refocus;
  - an attach that lands while a park is killing the process does not resume it; the next does.
- `e2e/support/fixtures.ts` closes the page before stopping the daemon and `processes.ts` sends a
  second SIGTERM: workarounds for the shutdown hang, no longer needed.
- `pnpm e2e --headed` lays panels out at twice their box on a Retina display; headless is right.
- No line-coverage measurement is configured.

## Features

| # | Feature | Phase | State | Gate |
|---|---|---|---|---|
| F01 | scaffold + `@augdeck/shared` | 0 | **validated** | M0 ✅ |
| F02 | daemon PtyManager | 1 | **validated · merged** | — |
| F03 | WebSocket bus (daemon + store) | 1 | **validated · merged** | — |
| F04 | UI shell (Dockview/TabStrip/leader) | 1 | **validated · merged** | — |
| F06 | Claude Code plugin + hook ingest | 1 | **validated · merged** | — |
| F08 | `augdeck` MCP server | 1 | **validated · merged** | — |
| F05 | TerminalHost (xterm.js) | 1b | **validated · merged** | M1 ✅ |
| F07 | state machine + fleet sidebar | 2 | **validated · merged** | M2 |
| F09 | decision taskbar | 2 | **removed** (C6 5.0.0) | — |
| F10 | native panels | 2 | **validated · merged** | M2 |
| F15 | skill (draft) | 2 | **merged**; trigger open (see below) | M2 |
| F12 | persistence + resume | 3 | **validated · merged** | M3 |
| F14 | OS notifications | 3 | **validated · merged** | M3 |
| F11 | git panel | 3 | **removed** (C6 2.0.0) | — |
| F13 | parking | 4 | **validated · merged** | M4 ✅ |
| F16 | resources panel | 4 | **removed** (C6 2.0.0) | — |
| F17 | HTML panels (iframe) | 4 | **validated · merged** | M4 ✅ |
| F18 | named layouts | 4 | **removed** (pre-publication cut) | — |
| F20 | panel actions + runners | 4 | **removed** (pre-publication cut) | — |
| F19 | adaptive profile | 5 | gated (≥1 week of real data) | — |
| F23 | test panel + commit gate | 4 | **removed** (pre-publication cut) | — |
| F24 | feedback reporter | 4 | **validated · merged** | M4 |
| F22 | applets-lite (P02) | 5 | doc written, not implemented; needs a redesign (runner pool gone) | — |
| F26 | multiplatform (Windows/macOS/Linux) | 5 | **implemented**; autostart part removed (pre-publication cut) | — |
| F28 | auto-update | 5 | **removed** (pre-publication cut); the desktop app carries its own updater | — |
| F27 | new session by chord + cwd picker | 5 | **implemented**; C1 documented late (2.4.0) | — |
| F29 | session groups in the tab strip | 5 | **validated · merged** | — |
| F30 | fleet scope + context menu | 5 | **validated · merged** | — |
| F31 | live panel's own tools | 5 | **validated · merged** | — |
| F32 | live panel per iteration (hooks, pending, on_action) | 5 | **validated · merged** | — |
| F25 | federation in the viewer (1 UI, N daemons) | 5 | doc accepted, C1 bumped; unblocked (M4 closed), **behind F26** | — |
| F34 | desktop app (Electron) | 6 | **implemented**; macOS validated without signing; Windows/Linux, signing and auto-update not verified | — |
| F35 | feedback reports as GitHub issues the operator files | 6 | **implemented**; opening the link from the app is a human check, not done | — |
| F36 | a grouped session lives only in the fleet (C6 4.0.0) | 6 | **validated · merged**; narrow-strip readability is a human check | — |
| F37 | diff panel: the session folder's git diff on demand (C1 3.1.0, C3 4.1.0, C6 4.1.0) | 6 | **validated · merged** | — |
| F38 | expanded panel: any context panel over the window (C6 4.1.0) | 6 | **validated · merged** | — |
| F39 | review comments on a diff panel, sent to the session (C1 3.2.0, C3 4.2.0, C6 4.2.0) | 6 | **validated · merged** | — |
| F40 | diagram zoom and pan in a `mermaid` panel (C6 4.2.0) | 6 | **validated · merged** | — |
| F41 | zoom for every panel but `mermaid` (C6 4.3.0) | 6 | **validated · merged** | — |
| F42 | theme tokens, type scale, bundled fonts | 7 | **implemented** | — |
| F43 | app icon and favicon | 7 | **implemented**; Windows and Linux icons not looked at | — |
| F44 | window chrome (C6 5.1.0) | 7 | **implemented**; the macOS title bar is a human check | — |
| F45 | docks follow their content (C6 5.2.0) | 7 | **implemented**; the terminal's re-fit on a session switch is a human check | — |
| F46 | canvas panel (C1 3.5.0, C2 2.2.0, C3 4.5.0, C6 5.4.0) | 7 | **implemented**; trackpad gestures and the canvas in the installed app are human checks | — |
| F49 | terminal glossary (C1 3.7.0, C3 4.6.0, C5 3.1.0) | 7 | **implemented** on `f49/terminal-glossary`, not merged; the WebGL renderer in the desktop app is a human check | — |

MVP cut (00-ORCHESTRATION): F01–F10 + F15(draft) + F12 + F14.

## Gates

| Gate | State | Evidence |
|---|---|---|
| M0 | ✅ 2026-08-02 | `pnpm -w build` + `pnpm -w test` (48 tests) green; `pnpm dev` brings up `:7777` and `:5173`; `/healthz` → `{"ok":true,"version":"0.1.0"}`; daemon down → client reconnects on its own in ~1s with a new `hello` |
| M1 | ✅ 2026-08-02 | Driven in real Chrome against `claude` 2.1.220, via Playwright (see "How M1 was validated") |
| M2 | ✅ 2026-08-02 | Real Chrome + `claude` 2.1.220. Badge on its own: `idle → working → needs_you → idle`. `ui_ask` → chip in the taskbar (counter 1) → answered **with the keyboard only** (`ctrl+space d`, `1`) → chip goes away and the tool result reaches the terminal. Mermaid panel renders SVG. Two upserts of the same `panel_id "tasks"` → 1 tab, no duplicate. Fleet showed `1 needs you` with the live activity |
| M3 (without git panel) | ✅ 2026-08-02 | Real Chrome + `claude` 2.1.220, `kill -9` on the daemon. Back came: tab, panel, expanded layout and **frozen scrollback with the secret word readable before any resume**. Focusing the dead tab → `--resume` → Claude answered the secret word (continuous conversation). Unfocused window + `ui_ask` → notification `「m3」 needs you` / "Ready?" and title `(1●) AugDeck`. Measured separately: a daemon with a session in the database starts with **0** `claude` processes (resume is lazy), and `kill -9` on the daemon **leaves no orphans** (1 before → 0 after) |
| **MVP** | ✅ **complete** | F01–F10 + F12 + F14 + F15(draft), gates M0/M1/M2/M3 |

## Orchestrator decisions

1. **Node pinned at 22.17.1** (`.nvmrc` + `engines` + `engine-strict=true`). Reason: `node-pty`
   and `better-sqlite3` are native (risk listed in 00-ORCHESTRATION); the prebuilds of
   `node-pty@1.1.0` resolved without compiling. **Canonical PATH** (order matters):

   ```bash
   export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/v22.17.1/bin:$PATH"
   ```

   `~/.local/bin` **before** the nvm bin: there is a leftover `claude` 1.0.57 inside
   `~/.nvm/versions/node/v22.17.1/bin/` that masked the real `claude` 2.1.220 from
   `~/.local/bin/`. With the order above: `node` = 22.17.1 and `claude` = 2.1.220. Rule 6 of
   00-ORCHESTRATION (claude on the PATH for M1+ validations) depends on this. The old binary is junk
   from an old global install and is worth removing from the machine.
2. **All dependencies of the locked stack (02-CONVENTIONS) already installed in F01**, in each
   package. Reason: `packages/*/package.json` belongs to F01; if each subagent added
   its own, F03/F04/F05/F10 would collide on the same file at every merge. A subagent that needs
   a new dependency STOPS and reports.
3. **`packages/daemon/src/seams.ts` — interfaces between parallel features, owned by the
   orchestrator.** Declares `PtyLike`/`PtySpec` (F02), `BusLike`/`AttachableBus`/`BusClient`
   (F03), `SessionRegistryLike` (F03/F07) and `DaemonContext`. Reason: F02 and F03 are parallel
   and F03 consumes F02's API — without a fixed contract, two agents would negotiate the interface
   between themselves (forbidden by the orchestrator's rule 1). It counts as a contract: diverged, STOP and
   report.
4. **Registrars instead of shared editing of `server.ts`.** `server.ts` (F01) mounts
   `registerHookRoutes` (F06, `src/hooks/`), `registerMcpRoutes` (F08, `src/mcp/`) and
   `createBus` (F03, `src/bus/`). Each Phase 1 agent writes only inside its own directory and
   nobody touches `server.ts`.
5. **Replaceable placeholders**: `src/pty/manager.ts` (`NullPtyManager`) and
   `src/state/registry.ts` (in-memory `SessionRegistry`) exist so the daemon boots before
   F02/F07. F02 replaces the first while keeping `PtyLike`; F07 absorbs the second.
6. **F03's extended ownership**: besides `packages/daemon/src/bus/**` and
   `packages/ui/src/state/**`, F03 now owns `packages/daemon/src/state/registry.ts`
   in Phase 1 (it is what wires `session.create` to the PtyManager and emits `session.upsert`; without it
   M1 — "create 2 tabs from the UI" — does not close). F07 receives all of `packages/daemon/src/state/**`
   in Phase 2.
7. **F01's UI lives in the future owners' directories** (`ui/src/state/` for F03, `App.tsx` for
   F04), as a minimal scaffold to be replaced — not as code to preserve.

## Approved contract deviations

| Contract | Deviation | Rationale |
|---|---|---|
| C6 | **1.1.0**: dock = collapsed rail ⇄ expanded panel, and the default is a full-screen terminal | Operator request. Before, the `default` opened all three docks (terminal squeezed into 588px of 1400) and collapsing amounted to disappearing — a hidden surface without an affordance is a forgotten surface. Now every dock has both representations, the rail is the control itself, and closing a Dockview panel was disabled (closing the `central` group would unmount the TerminalHost, which C6 already forbade) |
| C1 | **1.2.0**: `hello.layouts` carries `json`; `hello.keybindings` | The UI saved the layout via `layout.save` and **could never read it back** (`hello` only sent ids) — M3's "layout comes back after restart" was unreachable; and C6 cited transport via `kv` that C1 did not define. Found by F04 |
| C1 | **1.1.0**: `Ask.defaultOptionId?` | `ui_ask` (C3) accepted `default_option_id` with no place in the `Ask` shape — the UI would never see it, and `leader+d`+`enter` (C6) needs it. Found by F08 |
| C1 | `git.status.repoRoot` and `.branch` are nullable | F11 requires `repoRoot: null` outside a repo; branch is null in a repo with no commit/detached |
| C1 | `pty.snapshot` promoted to its own message in the schema | C1 already cites it in the `pty.gap` row, with no row of its own in the table |
| C3 | **1.0.1**: `ui_ask` result `status: "timeout"` ⇄ `Ask.status: "expired"` (C1/C5) | The two contracts used different vocabularies for the same state; the persisted/transmitted one is C1's, the tool result's is C3's |
| C3 | **1.0.2**: tools appear as `mcp__plugin_augdeck_augdeck__*` | Verified live by F06 against Claude Code 2.1.220. A rule written as `mcp__augdeck__*` never fires — affects F09/F15 and any permission matcher |
| F02 | sessions start with `--dangerously-skip-permissions` by default (`AUGDECK_SKIP_PERMISSIONS=0` turns it off) | Operator request. **Consequence for C4/M2**: without a permission prompt, the `PermissionRequest`/`PermissionDenied` hooks never fire, so `needs_you(permission)` is unreachable in normal use — F07's reducer is still required to implement those transitions (C4 is law), but M2's "● in permission" branch is only exercisable with the env at `0`. `ui_ask` (a decision requested by the model) is not affected, so the taskbar keeps its main function |
| F02 | the daemon strips the `CLAUDE*` markers from the env before spawning | Found in M1: running augdeckd from inside a Claude session, the children inherited `CLAUDE_CODE_CHILD_SESSION` & co., believed they were a nested session and **turned off the transcript** — without a transcript there is no `--resume`, i.e. M3 would die. With the stripping, the session's `.jsonl` is written normally |
| seams | `BusLike.handle` is fan-out, not single-owner | F01's `Map` **silently** discarded the previous handler; `ask.resolve` needs to reach F08+F07+F12 and `panel.close` F08+F12. Found by F08 |
| — | `nanoid` in the daemon, outside the stack table | C4 specifies `sid` as a nanoid |
| — | `tsx` (dev) and `jsdom` (test) as devDependencies | dev/test tools, not runtime libs |

## How M1 was validated

I drove the UI in a real Chrome (Playwright, outside the repo) against real `claude` 2.1.220
sessions. Item by item:

| M1 item | Evidence |
|---|---|
| 2 tabs from the UI running real `claude` | created from the modal (`+` → cwd → Enter); the TUI painted and stabilized in ~3.3s each |
| TUI renders correctly (colors/cursor) | screenshot shows the Claude Code 2.1.220 TUI with colors, logo and cursor; WebGL renderer active |
| `leader+1/2` switches tab with screen replay | screen content **byte-for-byte identical** after a round trip; alpha ≠ beta |
| resize works | geometry changed, `pty.resize` went out on the WS, the TUI reflows and repaints |
| hooks `SessionStart`/`UserPromptSubmit`/`Stop` | all three in the daemon log, plus `MessageDisplay` |
| `/mcp` lists `augdeck` connected | `plugin:augdeck:augdeck: http://127.0.0.1:7777/mcp (HTTP) - ✔ Connected` |
| (extra) full round trip | prompt typed in the browser terminal → Claude answered in the same terminal |

**Two measurement traps** that apply to the next gates:

1. **A screenshot hash does not work for a live TUI.** The cursor blinks, so the screen never
   stabilizes and the replay seemed to fail. The right instrument is comparing **text content** —
   and for that it is enough to start Chrome without 3D, which makes xterm fall back to F05's DOM fallback and
   expose `.xterm-rows`. As a bonus, it exercises the fallback in a real browser.
2. **Not every warning on screen is ours.** The TUI showed "1 MCP server needs authentication" —
   those were the personal servers (Gmail/Calendar) inherited from the user's config, not the augdeck.
   Spawned sessions inherit the operator's global MCP servers.

## Pending re-partitioning before dispatching Phase 2

Raised by inspecting what F04 delivered. Three ownership collisions; none is the
agents' fault, it is my planning. Execute in a single seam commit right after F05's merge:

1. **`shell/panes.tsx` is a single file for four features.** Today it has the placeholders
   `CentralPane` (F05), `SidebarPane` (F07), `ContextPane` (F10) and `BottomPane` (F11) — all
   inside F04's ownership. Fix: each feature exports its component from **its own
   directory** (`terminal/`, `fleet/`, `panels/`, `git-panel/`), I create the stubs and wire
   `panes.tsx` once; after that nobody touches it again.
2. **`shell/tab-badge.tsx` does not exist.** F07 has that path in its header as "coordinated",
   but F04 made the badges inline in `TabStrip.tsx`. Fix: I extract the badge into
   `shell/tab-badge.tsx` and F07 becomes the owner of only that file — `TabStrip.tsx` stays untouched.
3. **The taskbar has its container and content under different owners.** `shell/Taskbar.tsx` (F04) already accepts
   `children` and collapses when empty, but what renders it is `Shell.tsx` (F04) and the chips belong to F09
   (`ui/src/taskbar/**`). Fix: `Shell.tsx` now mounts `taskbar/TaskbarChips` as a child.

Also: F07 takes over all of `packages/daemon/src/state/**` (today with F03's minimal registry,
no state rule) — this needs to be said in the dispatch.

## P01 — accepted and incorporated (2026-08-02)

Proposal `docs/proposals/P01-components-actions.md`. **The MVP cut does not change**; everything that is
new is born gated in phase 4 (F20), answering `isError "not yet enabled"` until then.

| Delta | Where |
|---|---|
| `content` schema enumerates the shapes per kind, with an example per arm | **done and verified** (C3 1.0.3) |
| `stack` kind, `actions?`, `Action` shape, +2 lines in the instructions | C3 **1.1.0** (instructions already synced in the daemon — the test is byte-for-byte) |
| `action.invoke`, `runner.*`, `runner.upsert/removed`, shared streamId | C1 **1.3.0** |
| `Runner` shape in its own map | C4 **1.1.0** |
| `runners` group in the bottom + rail badge + tab strip | C6 **1.2.0** |
| new feature | `docs/features/F20-actions-runners.md` (phase 4, effort L) |

Two decisions that P01 left open or that reality forced:

1. **Runner attach got its own messages (`runner.attach/detach/input/resize`)** instead
   of reusing `attach` with `rid` in place of `sid`. `sid` is tab identity and appears in
   `Session`, `Panel`, `Ask`, hooks and persistence; letting a `rid` travel in that field would force
   every `attach` consumer to guess what it received. `attach.ok` **is** reused as the
   response — identical payload and the client knows what it asked for.
2. **The discriminated union over `{kind, content}` cannot be implemented in this SDK.** I did it as
   P01 asks, inspected the real `tools/list` and the schema came out `{"type":"object","properties":{}}`
   — the model would have **no parameters at all**, and the tests passed because validation still happens
   on the server. I fell back to the union on `content` (5 typed arms, an example in each), which delivers
   the proposal's motivation with a valid schema. The kind↔content pairing stays in the handler, with the
   actionable `isError` that C3 promises.

## Import an existing conversation (C1 1.4.0)

Operator request, made after the MVP closed. The puzzlement that originated it is legitimate and
every new user will have it: *"I'm in a Claude session, why doesn't it show up in the augdeck?"*

The augdeck cannot **adopt** a process that is already running — you do not attach a PTY after the fact, and
decision 5 makes the daemon the owner of the PTYs. But the conversation, not the process, is the durable asset:
`claude --resume <id>` in a daemon PTY delivers the same value by reusing F02 + F12 whole.

`resume?` field in `session.create` + an optional field in the modal. The id becomes `claudeSessionId` right at
creation, otherwise a restart before the first hook would lose the conversation. The daemon **does not validate** the
id: the transcript layout is unstable (decision 10) and `claude` itself complains in the terminal, which
is where the operator is looking.

Verified with a real conversation: I imported a transcript that was born outside the augdeck and the model
answered the secret word agreed on in that session. The UI warns that the original session is still
running if it is open somewhere else.

## Open risk no. 1: the skill does not fire on a work prompt

F15 measured it, and I reproduced it: with the plugin installed, the skill loads on a
**"explain X"** type prompt (F15's scenarios 2 and 4 pass), but **not** on a **"do X"** type prompt —
a multi-file refactor runs to completion calling **zero** UI tools. F15 saw this in 4
runs of scenario 1 and 1 of scenario 3.

This attacks the product thesis: panel and taskbar only exist if the model uses them without being reminded.

What has already been tried and **measured by me**, in headless mode (`-p`):

| Attempt | Result |
|---|---|
| A `START HERE` line in C3's instructions pointing at the skill | **did not solve it** — zero UI |
| Rewriting the skill's `description` leading with work triggers (refactor/migrate/fix) | **did not solve it** — zero UI |

F15 reported success with an equivalent line, but injected as a **system prompt**, which is not
the same channel as an MCP server's `instructions` — hence the divergence.

**What has NOT been measured yet**: **interactive** mode, which is the only one the augdeck really uses.
The attempt ran into Claude Code's trust dialog in a new directory (the same obstacle
F15 hit), so the headless result does **not** transfer automatically. The two
lines stay in the instructions (cost ~200B of a 2KB budget) because they are plausible on the
interactive path, but they are **explicitly unverified**.

Next step: this is exactly what F15's refinement in phase 4 exists to solve, now with
a measured hypothesis instead of a guess. If the trigger cannot be solved by wording, the way out is
mechanical (e.g.: a `UserPromptSubmit` hook injecting the reminder) — which would require a C2 bump, which
today is a pure mirror.

## `progress` kind (C3 1.2.0) — effort S, no phase dependency

Operator request after seeing, in the live test (`docs/notes/live-test-fib.md`), the model
improvise an ASCII bar in markdown. It worked, and that is precisely why it went unnoticed:
it cost ~4x more tokens per update, the UI had no way to animate between two blocks of prose, and the
collapsed rail could not derive "12/20" from text.

Delivered together: C3 1.2.0 (kind + typed arm in the union, with an example), C1 (kind in the `Panel` shape
+ valid and invalid golden fixture), renderer in F10's registry (CSS bar with a transition,
pulsing when indeterminate, done/failed visuals), C6 1.4.0 (badge on the collapsed rail —
the concrete payoff of structured data) and a section in the skill marking the ASCII bar as an
anti-pattern. Noted in P02 that the applet `collect` must be able to emit the same shape, so the
self-reporting job runs without the model in the loop.

## Freedom ladder (C3 1.3.0) and the `progress` backlog

Operator design decision, formalized in the contract: **extending a component is composing it, not
redesigning it**. `stack` now embeds typed blocks (`progress`, `table`, `tasklist`,
`mermaid`), so the rail badge and animation survive inside a composition. Out, with a
declared reason: `diff` (heavy, not virtualized), `html` (rung 3 and a trust boundary) and
recursive `stack` (nesting has to be bounded). Cheap amendment: F20 had not been
implemented yet, and nothing already delivered changes.

The skill gained the explicit ladder — rung 1 typed kind (default), rung 2 composing stack,
rung 3 html — with the criterion for climbing being *"can the rung below express this?"*,
never aesthetics.

**`progress` renderer backlog** — of the three items requested, **two were already implemented**
in the previous merge and do not become backlog: color by `state` (green/red in the fill and in the
glyph) and smooth transition (`width 400ms ease`, with `prefers-reduced-motion`). What remains pending is
only:

- **Optional ETA.** Worth deriving in the UI (rate between updates × remaining) instead of asking the model:
  it keeps the promise "the model sends numbers, the UI draws" and also works for P02's
  self-reporting applet, which has no model in the loop to estimate.

## F20 merged — seams applied and the blocker it found

The agent delivered runners, `stack` and the action button, and stopped at a real contract hole instead
of improvising: C3 1.1.0 declared `actions[]` in the `ui_panel_upsert` input, but neither C1's
`Panel` nor C5's table had anywhere to carry it — the daemon **accepted and silently
discarded it**. Closed by the orchestrator: C1 1.10.0 (`Panel.actions?`, ≤4), C5 1.3.0
(`panels.actions_json`, migration 002), pass-through in `tools.ts`, the daemon index now
indexing the footer besides the `stack` items, and `PanelHost` drawing the row under any kind.
A test covers the two points where it leaked (wire and restart).

The 002 reservation for F19 was reallocated: `migrate()` rejects a version gap, so a number that is
reserved and vacant blocks the boot of whoever comes after.

**Pending items inherited from F20**, both off the critical path:

1. **A rehydrated panel loses its actions in the daemon index.** `PanelActionIndex` is fed
   by published `panel.upsert`; persistence rehydrates via `snapshotProvider` without republishing.
   Consequence: after a daemon restart, clicking an action on an old panel does not find the
   `Action`. The clean fix is a `currentPanelStore()` seam — not invented now because it is a
   new contract for convenience.
2. **`runners/streams.ts` duplicates ~150 lines of `bus/pty-stream.ts`** because `BusLike` does not
   expose viewer registration; it allocates streamIds from the top of the u16 space so as not to collide.

## Long-tool watchdog (C4 1.3.0)

`activity.toolStartedAt` records the `PreToolUse` and goes away on `PostToolUse`/`PostToolUseFailure`.
Without that field there is no way to tell "tool running for 12min" from "last tool finished 12min ago" — the
chip would lie in half the cases. The taskbar decides the threshold (10min) and the text; the chip only offers
the jump to the session, because **killing** requires the runner infra and a return path that nobody
specified. Declared pending item: `activity.since` is updated on `PostToolUse`, so the chip
goes away the instant the tool returns — that is the right behavior, but it means a tool that
hangs and unhangs on its own never leaves a trace in the feed.

## F24 merged — what its guard caught

The agent embedded a test that compares `CONTRACT_VERSIONS` with the headers of
`docs/contracts/*.md`. It broke at merge exactly as it should: C1, C2, C4 and C5 had been
bumped the same night. Worth keeping — it is the only place that forces the feedback report to tell the
truth about which contract it was generated against.

The outbox's migration 003 became a real file now that 002 is no longer reserved;
the `CREATE TABLE IF NOT EXISTS` stays, because the reporter creates the table on its own connection in any
daemon that has already run before.

The pending items F24 left about its git sink (`feedback-sink/`, `feedback.branch`, the clone not
being shallow) are gone with the sink: see F35 below.

## `other` kind (C3 1.5.0) — the emergency exit that reports itself

Free-form JSON ≤32KB with a generic renderer (path→value, collapses after 12 lines), and every use
fires `missing_component` auto-feedback through F24's `fileAuto` carrying **the shape, never the
values**, with dedup by shape-hash. The renderer is on purpose poorer than a typed kind: a
comfortable `other` would mean nobody ever asks for the real component.

Detail found while coding, which was worth the price of the feature: with optional `data`, that union arm
matched **any** object and silently weakened validation of every other kind — the
invalid `mermaid` fixture started being accepted by the schema. `data` is required because of that, not
for semantics. Verified on the real `tools/list` (9 kinds in the enum, 8 arms with an example), not only
by test.

## M4 gate (2026-08-03) — **closed**

Real Chrome + `claude` 2.1.220. Detail and evidence in `docs/notes/night-report-2026-08-03.md`.
Parking: parked in **120.1s** with `idleMinutes:1`, **preserved the `claudeSessionId`**, freed
a process tree, and came back in **255ms**. Resources: 4 rows with plausible RSS and
`procCount>1`. Layouts: the `terminal-surface` node is the same object before and after the switch.
Footer actions and the `other` kind render against a real `claude`.

**Iframe/html: validated** after F17's merge, in the same gate and with the same real `claude` —
the `html` panel renders and the `iframe` comes out with `sandbox="allow-scripts"` and **no** `src`. With
that M4 closes: all of its items have evidence.

The gate is now `pnpm gate:m4`, repo code in `gates/`, not a session script.

### A correction to an earlier gate

F18 pointed out, and I confirmed, that the `workspace` layout was persisted and **never restored**:
`useLayoutPersistence` only saved, and the `DEFAULT_UI_FLAGS` are all collapsed. What I recorded
in M3 as "expanded layout came back" could not have come from restoration. Fixed by restoring
only the flags — replaying the serialized dockview would remount the terminal, forbidden by C6.

## F25 accepted (C1 1.13.0) — two corrections the validation imposed

The doc arrived coherent; what the validation changed were the auth **mechanism** and the grouping
**scope**. Both would change the agent's work, so they were closed before scheduling.

1. **Auth cannot be decided by the peer's address.** The assumed transport is
   `tailscale serve --bg localhost:7777`, a reverse proxy that runs on the machine itself: every
   tailnet connection reaches the daemon coming from `127.0.0.1`. The rule "loopback needs no token"
   would let through exactly whom it should block — and along with it would open remote `/mcp`, which is tool
   execution one `curl` away inside the tailnet. Confirmed in the code: `BIND_HOST` is
   `127.0.0.1`, so today **every** peer is loopback. Mechanism adopted, with the same intent:
   a **separate listener**, which only exists with `auth.token` configured, serves only `/ws` (with
   `?token=`) and `/healthz`, and always answers 404 on `/mcp` and `/hooks`.
2. **The fleet already groups by `cwd`**, and two PCs have `/home/u/project` without it being the same directory —
   grouping by path alone **silently merges sessions from different machines**. The key becomes
   `(daemonId, cwd)`, with the machine as the outer level. It became acceptance 9.

Also recorded in C1: the three things that are **per connection** and that, treated as global,
corrupt data without an error: `lastSeq` (one daemon's counter), `streamId` (two `attach.ok` from
different daemons deliver the same id — today `bindStream` is global) and `sid` (not unique across
machines).

**Already delivered** from this feature: `hello.daemonId` + `hostName`, with `daemon.id` persisted in `kv`.
Verified live — the same home reopened returns the same id, a different home returns another, and both
report the **same** `hostName`, which is why the contract says it is a label and never a
key. The `attachRemoteListener` seam exists and is called by `server.ts`; the body belongs to F25.

## Gates became repo code (`gates/`)

Until now the M1–M4 gates were session Playwright scripts, outside the repo: nobody other than the
orchestrator who wrote them could reproduce a gate, and the evidence died along with the
session. Now `pnpm gate:m4` runs from the repo.

`gates/` is a workspace member so the deps install, but it **stays out of `pnpm -w test`** (vitest
only scans `packages/*`). It is deliberate: the suite is hermetic and runs in ~16s; a gate needs
a GUI Chrome and a logged-in `claude`, and its result is **judgment with evidence**, not a
green tick — automating pass/fail on top of that is the start of a gate that lies.

What the suite already covers and what it does not is in `gates/README.md`. In short: 9 daemon
test files start a real daemon (`startDaemon`) and 4 speak real WebSocket; git runs against
real git repositories; parking kills real processes. What none of them reaches is the
browser — and that is exactly where the expensive bugs lived (tool schema serializing `{}`, a
`hello` field nobody read, actions accepted and discarded).

## F17 merged — the cage was proven, not claimed

Acceptance 2 asked for a demonstration, and the agent delivered literal console output from a real Chrome 150
with the production `srcdoc`: external and local `fetch`, `XMLHttpRequest`, `WebSocket`, `window.top`
(location and document), `document.cookie` (read and write), `localStorage`, remote `<img>`,
`window.open` and top navigation — **all blocked**, with the host having written a cookie and
localStorage before mounting the iframe so there was something to leak. Two traps recorded for
whoever writes a regression: `new WebSocket()` **does not throw** in the constructor (it dies in the handshake,
`readyState=3`) and `window.open` returns `null` instead of throwing.

**`@modelcontextprotocol/ext-apps` assessed and declined**, with measurement: the official dialect requires the
`App` class inside the iframe, which would mean embedding 330KB of runtime in every `srcdoc` —
65% of C3's 512KB ceiling — and forcing the model to program against a JSON-RPC handshake instead
of writing an `onclick`. On the host side, `AppBridge` exists to forward `tools/call` to an
MCP server, and the UI is not an MCP client of anything. Analysis and migration path in
`docs/notes/appbridge.md`. No new dependency.

**Blocker closed by me: C1 1.14.0.** 1.9.0 declared `panel.action` only server→client, so
the bridge produced the right shape and had no wire — the widget's request died in the console. The agent
refused to reuse `action.invoke` (it requires an `actionId` declared in F20's index and does not carry
`payload`), which was the obvious improvisation. Verified live: a client `panel.action` reaches the
daemon and comes back rebroadcast with the same shape.

**Origin check with an opaque origin**: a sandbox without `allow-same-origin` delivers
`event.origin === "null"`, which identifies nobody. The identity used is
`event.source === iframe.contentWindow` — a reference to an object the host itself created,
impossible to forge. It is the same choice as the official SDK.

## `app` kind — merged and validated (2026-08-09)

No feature number: it came straight out of C3 2.2.0 / C1 2.3.0 / C5 2.1.0, in the same cage as F17 and under
the same `panels.html` gate — revoking one revokes the other, because it is the same iframe. A panel stops
being markup resent whole: the view travels once in `ui_panel_upsert`, the state travels as a shallow
patch through `ui_panel_state`. Embedded runtime = **15,410 bytes** (preact.min.umd 11,272 + htm.umd
1,364 + shim 2,774), zero network; C3 said "~13KB" and was corrected.

**Validated in real Chrome** (the agent proved it at the seams; jsdom does not execute a sandboxed `srcdoc`):
`sandbox="allow-scripts"` without `src`, view rendered from the vendored bytes,
`window.top` and `document.cookie` = `SecurityError`, `origin` = `"null"`, external `fetch` blocked
by the CSP, `augdeck.action` reaching the daemon with `payload`, and the patch updating **the same
iframe node** (identity marked before the patch, read after) instead of remounting.

**Measurement trap recorded:** Playwright's `frame.evaluate()` runs via CDP, which **ignores the
CSP** — `eval('1+1')` returned `2` and looked like a hole in the cage. Evaluated by the document's own
script, `eval` and `new Function` give `EvalError`. Whoever writes a CSP regression has to make the
page evaluate and only then read the result; measuring via `evaluate` measures Playwright, not the product.

**Defect found along the way:** the front end baked the daemon port in at build time
(`ws://127.0.0.1:7777`), so when served by the daemon itself on any other port it did not
connect — F26/F27 would never have worked off the default. Now the origin that delivered the page
is the daemon (`location.host`), and `VITE_AUGDECK_PORT` only applies in dev, where the page comes from vite.

**Open:** `docs/features/` has no doc for the kind, and the ladder inversion the operator
sketched ("the context is the playground") has not been decided — the skill today puts `app` as rung 4,
above `html`, keeping the typed kinds as the default.

## Releases 0.5.0 · 0.6.0 (broken) · 0.6.1

- **v0.5.0** — F31, the live panel's own tools. Verified: checksum, boot on `0.5.0`, UI 200.
- **v0.6.0** — **published without artifacts**. The workflow's `verify` failed and the build job never even
  started; the tag stayed as Latest with no asset at all, which silently removes the upgrade path of every
  machine. Title edited to say so.
- **v0.6.1** — the same as 0.6.0 plus the fix. 6 assets, workflow green.

**The cause was a test that timed the machine** (`F12 acceptance 5`, `ms/op` under a burst):
0.036 ms/op here, 62 ms against a bar of 50 on the shared runner. It is the **second** time in this
codebase — the first was parking's `fs.watch` — and the first that cost a release. The numbers
became logs, the invariants the test promises (no lost write, socket alive) are still
asserted, and the hook-ingest bar went from 50ms to 500ms: ten times the measured budget,
which still catches an ingest that became synchronous. Rule written in `02-CONVENTIONS.md` and in the release
skill's gate, which is where it bites.

**Two-hop update proven**: a session and an `app` panel created on **v0.4.0** via the old path
(`ui_panel_upsert kind:"app"`) went through 0.5.0 and arrived at 0.6.1 with `claudeSessionId`
intact and the panel still accepting `ui_app_state`.

**Not validated**: Linux and Windows. The three releases were only run on `darwin-arm64`.

## F32 merged — the panel is born at the start of the work

Preact hooks in the cage, `state.pending` reserved and `on_action` delivering the operator's click
to the model. 707 tests green (+11), no new C1 message, no migration.

**Measured on the real client path** (WebSocket, not publishing on the bus — my first probe
published on the wrong side and came out all empty): a panel **without the field** and with `off` write **nothing**
to the PTY; `prefill` writes 139 chars without `\r` (does not submit) and elides a 5000-char payload;
`ask` submits with `\r`; and a `ui_app_state` **does not disarm** `on_action`.

That last one was a real bug the agent caught on its own: `patchState` rebuilt `{view, state}` and
erased the field, so every patch silently left the panel mute.

**Embedded runtime: 20,174 bytes** (preact 11,346 + hooks 3,761 + htm 1,364 + shim 3,703),
+4,764 over the 15,410. Exported as `RUNTIME_PARTS` and pinned by a test, so the contract cites a
number someone holds.

**My mistake that it found:** the per-part breakdown I wrote in C3 2.2.0 was off by 74 bytes
between preact and shim. Right total, wrong attribution. Corrected.

**Asymmetry recorded, not resolved:** for `Action{target:"claude"}` F20 guarantees that the
tooltip shows the exact text to be injected — the click is informed consent. On a button
drawn by the view, the host has nowhere to hang a tooltip, so with `on_action:"ask"` the operator
**has no preview of what the click submits**. Partial mitigation: the submitted line appears in the
terminal right after. It is the only point where F20's rule has no equivalent.

## F31 merged — the live panel gets its own door

`ui_app_upsert` + `ui_app_state` (it was `ui_panel_state`), and `app` leaves the `ui_panel_upsert` enum.
C3 3.1.0. Reason, reported by the operator: the model delivered a table and text where an app fit —
as an enum value the capability was invisible. 696 tests green, no new C1 message.

**The boundary, which was the risk:** the `kind` `"app"` stays on the wire and in the database. The agent solved it
with `toolPanelKindSchema = panelKindSchema.exclude(['app'])` — the subset belongs to the tool, the shared enum
does not move. Proven by a test that writes a `kind:"app"` row **directly into the
database** through `PanelRepo`, without going through any tool of this version, and checks that it rehydrates and
still accepts a patch after the restart.

**The diff's only magic**, fenced by a test: a `z.custom` union arm that the SDK's `strictUnions`
drops from the published JSON Schema, so the `kind:"app"` payload **parses** and the handler —
not the validator — answers the single line that names the new tool. Without it the error would come out with two
concatenated issues, violating C3's rule 1.

**Verified live** against a real daemon, via an MCP client: 8 tools published with
`ui_app_upsert`/`ui_app_state` and without `ui_panel_state`; the `inputSchema` of `ui_panel_upsert` does not
contain the substring `app` anywhere, and the 9 kinds remain visible; `kind:"app"` returns
`ui_panel_upsert no longer takes kind "app": create the live panel with ui_app_upsert(...)` on
**one** line; a nonexistent panel in `ui_app_state` names `ui_app_upsert`.

**Two things the agent handed back to me and I closed** — both were the feature failing
halfway: C3's `instructions` (always in context, before any tool) did not mention the live
panel, and the `augdeck` skill preloaded via `ToolSearch` only `ui_status` and `ui_panel_upsert`, so
`ui_app_upsert` could arrive deferred and never be seen. Both fixed; instructions at 1172
bytes, within the 2KB ceiling.

**Pre-existing flake recorded, not fixed:** `pty.test.ts > passes --plugin-dir and
--resume to claude` failed in 1 of the agent's 3 runs. `waitForLine` returns on seeing `ARGV` and the
test immediately asserts the following argv lines, which may come in another PTY chunk.

## F30 merged — fleet scope and the first context menu

F29 had delivered half: the folder existed in the strip and the fleet stayed global, so the group did not
focus anything. In came `scopeGid` (viewer, not persisted), the filtered fleet with an exit banner,
and the product's first context menu — which exists because `group.rename` and `group.remove`
were in C1 2.4.0 **with no surface that called them**. 692 tests green (+31).
No new protocol message: everything already fit on the wire.

**My correction before the merge.** The agent scoped on click and `1..9`, but left `n`/`p`/`space`/
`ctrl+tab` out — C6 said "click", and it read it literally. In practice the fleet showed one group
while the terminal showed another. I unified it: **every operator selection scopes, whatever
the gesture**; automatic focus (falling back to MRU, boot focus) does not scope, which is what keeps F5
global. C6 2.2.0 amended to say so, and three tests pin the rule.

**My mistake along the way, corrected:** my test "stays put when focus falls back" removed both
sessions from the group, so the scope dropped by acceptance 6's rule and the test passed without proving anything —
a disguised duplicate. Rewritten to remove only the active one, leaving the group alive.

**Verified in real Chrome**, with a real right click (`mouse.click({button:'right'})`, not
`dispatchEvent`): global 3 rows / `3 working` → click on the group tab → 2 rows, banner
`release`, `2 working` (counters follow the list) and `activeSid` intact on `docs`. Menu with
the 3 items, mounted on `document.body` (the strip scrolls and clipped it), focus on the first item, `ArrowDown`
moves down, `esc` closes. Removal with members: *"Remove release? 2 sessions go loose. Nothing is
closed."* — confirmed, the 3 sessions stay alive and loose, scope goes back to global.

**Earlier defect, found by the agent live and NOT fixed** (F04/F09, outside F30): the
`layout.save` fired at boot comes back through `hello` and the restore applies after the operator has already
touched a dock — the sidebar collapses on its own seconds after being expanded. It is a restore race,
not an F30 regression.

## F29 merged — groups, and the missing seam

In came: `daemon/src/groups/**` (store + repo + C1 handlers), migration `004_session-groups.sql`,
`ui/src/shell/{tabRows,groupCollapse,GroupField}` and the strip with a group tab. 661 tests green
(+56), build and typecheck clean.

**My correction before the merge, at the seam.** The agent stopped and reported, as the rule requires:
`CreateSessionInput` had no `gid` and `session.create` belongs to `bus/handlers.ts` — neither of the two is
its own. The way out it found was to correlate message and session by a creation queue with a 1s
window. It works in the test and fails in the fleet: `bus.handle` is fan-out, two viewers creating at the same
time can swap the sessions' folders, and a spawn over 1s silently loses the group. I closed it
with `GroupResolver` on `BusLike` (same pattern as `keybindingsProvider`): the group is resolved
**before** the session exists, and the whole `CreateClaims` went away. I also swapped the order of
`groups.close()` with `persistence.close()`, which it pointed out.

Measured on the wire after the fix, not claimed: `session.create` with a group name emits **1**
`session.upsert` already with `gid` (it was 2), the typed name `"  Release  "` becomes group `"Release"`,
a second create with `"release"` reuses the same `gid`, a nonexistent `gid` returns `unknown_group` and
**does not create a session** (before it would create and fix later), an empty group comes back from the restart with the
sessions intact.

**Verified in real Chrome** with the production build: closed `1▸release2` with `alpha` on `2`;
open `1▾release2 / 2 beta / 3 gamma / 4 alpha` — numbering follows the rendered rows.
A member's `needs_you` shows up in the closed group's stats. And the `.xterm-screen` node has the
same identity after two toggles: collapsing does not remount the terminal (C6).

**My measurement trap, recorded:** `parseServerMessage` returns `{ ok, value }`, not the
message. My first probe read `m.t` from the wrong envelope and reported everything zeroed — three rounds of
"the product is broken" that were the test client. A probe that measures wrong accuses the innocent.

**Open:** `state/actions.ts` (`actions.createSession`) still has no group fields — it is a parallel
imperative surface the shell does not use, but they are two paths to the same `session.create`.

## F26 — implemented (2026-08-04)

In came: `daemon/src/platform/**` as the single seam (shell per OS, process table, tree
kill), the `ps` parser accepting `Win32_Process` CSV **on the same lines** (same tree
walk, proven by a test that compares both sides), `taskkill /T /F` on park — without it Windows
leaves grandchildren alive and the RAM does not come back — and `scripts/{install,update,service}.mjs` covering
launchd / systemd-user (with `enable-linger`) / Task Scheduler `onlogon`. `install-launchd.sh`
became internal code and was removed.

Bug caught in the smoke itself: my `uninstall` did `bootout` but **did not delete** the plist, unlike
the `.sh` it replaced. Fixed before the commit.

Unix-only on purpose: `dev.sh` and `smoke-hooks.sh` — they are
dev/diagnostics, not an install path.

## F26 — the context of when it was written

The operator's **main machine is Windows**. M0–M4, every measurement this week, every gate: all
ran on macOS. The augdeck is not multiplatform — it is unix with luck, and F26 exists to swap
"probably works" for "measured on all three".

The audit done on the code (not presumed) found six hard breaks and one cosmetic one. The two that
**fail silently** are the dangerous ones:

1. **`pty/manager.ts:85` tests `basename(command) === 'claude'`.** On Windows the executable is
   `claude.cmd`, so `isClaude` becomes `false`, `--plugin-dir` is never passed, the plugin does not
   load — and the session comes up looking healthy. Without the plugin there are no hooks, and without hooks the augdeck
   is blind: no state, no C2 reminder, no F23 gate.
2. **`hooks.json` calls `shim.sh` via bash.** Same consequence, different cause.

The others: runner shell (`bash -lc`, F20/F22), `ps` for the metrics (F16), tree kill on park
(emulated signals on Windows do not go down the tree, so the RAM does not come back), and `scripts/*.sh`.

**C2 1.3.0: native shim per OS, and the measurement decided.** The first version of this spec
put node on every platform, for uniformity. The operator questioned the timings and was
right: node costs **40ms** median against **10ms** for the shell (macOS, 10 runs), and a turn
with 10 tool calls fires ~22 hook events — ~0.9s against ~0.2s per turn, paid precisely on the
machine with the least headroom. Uniformity is not worth 4× on every event.

What stayed:
- **Linux needs nothing.** Verified: `shim.sh` is pure POSIX, runs under `/bin/sh` (dash)
  in both modes, at 10ms. I only changed the shebang from `bash` to `sh` so as not to require bash installed.
- **Windows: `shim.cmd`** (written, still to be measured on the machine), cmd.exe + `curl.exe` — which has been part
  of Windows since 10 1803. **PowerShell is the trap**: its startup alone costs more than the
  whole budget.
- **Node becomes plan B**, for the case where `curl.exe` does not exist; detected at install time, not on the
  first hook.

`hooks.json` is now generated by `install.mjs` from a template, because a hook entry
is a single command string and we are not going to depend on Claude Code supporting per-platform
conditionals.

Acceptance 1 is what matters: **full M1+M2 on Windows**, with the `claude` TUI rendering
correctly via ConPTY in xterm (colors, cursor, resize reflowing). I do not have the machine, so it becomes
a detailed human checklist.

## First release, and what the e2e caught (v0.2.0 → v0.2.1)

The `release` skill was written and executed. The workflow ran, published the artifacts, and the e2e on the
real artifact **failed v0.2.0** with two packaging bugs — both silent, with the
daemon coming up looking healthy:

1. **No migrations in the package.** `tsc` does not copy `.sql`, and the packaging step deleted `src/`,
   which was the fallback. The daemon came up with *persistence off*: one error log and nothing more.
   It was exactly the failure mode the operator wanted ruled out — sessions lost on restart.
2. **No session at all.** Packaging loses the execute bit of node-pty's `spawn-helper`;
   every spawn died with `posix_spawnp failed`. Confirmed by comparing the mode in the repo (`-rwxr-xr-x`)
   and in the package (`-rw-r--r--`), and proven with `/bin/echo` failing through the package's node-pty.

**Neither one can be caught by the suite**: it runs from `src`, where the migrations always resolve and
`spawn-helper` is correct. Only an e2e on the artifact finds them. A test was left (`packaged.test.ts`)
that fails if the migrations stop going into `dist`, and `install.mjs` reapplies the execute
bit — redundant with the workflow on purpose, because not every extractor preserves the mode.

**v0.2.1 validated on the artifact downloaded from GitHub**: checksum matches, 3 migrations present,
`spawn-helper` executable, real session created, daemon taken down and brought back up on the same
`AUGDECK_HOME` → tab back with `claudeSessionId` intact and the frozen scrollback preserved.

`darwin-x64` **left the matrix**: it sat 2h in the queue on the `macos-13` runner in both releases,
while the other three built in 1–2min, and none of the operator's three machines is Intel
(Windows, this arm64 mac, Ubuntu). It is F26's own rule — an arch comes in when there is a machine
that needs it. A target nobody runs holding every release open is the worst of both
worlds. It comes back the day there is an Intel Mac.

## F28 — partly implemented (2026-08-04)

In came: `.github/workflows/release.yml` — fires on a **published release**, not on push: cutting
a version is a deliberate act documented by whoever cuts it, and the workflow only verifies on the tag, builds
the 4 targets and attaches `.tar.gz` + `.sha256` to the existing release (`--clobber`, so that re-running a build
that failed replaces instead of erroring) — `daemon/src/webui/**` serving the UI build from the daemon — registered
**last** so the catch-all does not swallow `/healthz`, `/hooks` and `/mcp` — `daemon/src/update/**`
with config reading, artifact choice by `(platform, arch)`, version comparison and
quarantine, and the front-end reload by `serverVersion`.

Defenses worth citing, because they are the kind of thing that only shows up later: the asset server
resolves the path and **refuses to leave the root** (`..`, encoded `..`, directory as file — 4
tests), and the update checker returns `null` on any surprise (no network, odd shape,
bad status) with a 2s `AbortSignal`, so the update is never the reason the machine does not come up.

**Install by release works**: `scripts/release.mjs` (`--check` | `install` | `update`) uses
`gh` as authentication — private repo, no token to distribute, no public artifact —
validates the sha256, and extracts into `~/.augdeck/versions/<tag>`, side by side, so going back is
pointing the service at the previous one.

Bug caught while assembling the package: the tarball I had specified **broke the UI**. The daemon
resolves the assets as `../../../ui/dist`, and in the flattened layout (`daemon/`, `ui/`) that escaped
the package root. Now the tarball mirrors the repo layout (`packages/daemon/dist`,
`packages/ui/dist`), so repo and release have the same shape and neither needs a path
exception. Assembled and actually tested: the packaged daemon comes up, `/healthz` answers and the UI
serves 200.

**Still missing for F28 to close**: downloading/swapping the artifact and the re-exec (including the `.old` dance on
Windows), and the health gate that triggers going back to the previous version. What exists is the decision
("there is a new version, it is this one, it is not in quarantine") without the arm that applies it.

Good side effect: an F13 test that failed under load (`fs.watch` with a 5s ceiling) started
failing **reproducibly** when the suite grew. It was not a flake — it was a tight ceiling
waiting for an OS event. Generous ceiling with early exit; 662 green in three runs
in a row.

## F28 — auto-update

Two of the three machines are autonomous: they have to update themselves, with no clone, no build, no
one logging into them. The first version of this spec was heavy (commit pull, verification in a
worktree, safe window in the middle of the day, restart by the supervisor). The operator cut it, and the cut
is right — the design became:

- **GH Actions on landing on `main`** publishes a Release with the targets; `cancel-in-progress: false`, so
  the current run finishes and from the queue only the last one runs. **Authenticated** download, no public artifact.
- **Update on start, and only on start.** With no live session at boot there is nothing to protect, and
  all the safe-window logic, poller and mid-turn restart goes away.
- **The front end is hot for free**: `hello` already carries `serverVersion`, so the page compares it with the
  value it loaded and reloads on its own. Zero new contract. New step: the daemon starts
  serving the UI build — today what serves it is Vite.

**Hosting the UI elsewhere (GitHub Pages) was tested and discarded.** From an HTTPS origin Chrome
blocks `ws://127.0.0.1` and `http://127.0.0.1` **before emitting any request** — none
reached the server, even with full CORS and `Access-Control-Allow-Private-Network: true`. In other
words, it is not PNA (which a header on the daemon would solve), it is an origin block; and Pages is forced HTTPS.
Recorded so the question does not come back: the UI comes from the Release, but what serves it is the daemon.

Two things that cannot disappear for being "simple":

1. **2s cap and fail-open.** The update can never be the reason the machine does not come up.
2. **Quarantine of the bad version.** "Update on start" makes the restart the only recovery
   path: without marking the broken version, the next boot downgrades to exactly it, in a loop.

**Trap measured, not deduced**: with the schema at 3, forcing `user_version = 8` (what a
rollback produces), `migrate()` returns 8 and **does not throw** — old code runs against a new schema
silently. It works as long as migrations are additive; a destructive one forbids automatic
rollback.

## Empty context bug (found in real use, 2026-08-05)

Symptom: navigating to a session and the context dock showing "no panels", even with panels
existing — and clicking the already active tab did **not** fix it, so the operator was stuck.

Cause: two navigation routes did different things. `useShellController.activate` (tab strip)
did three steps — `activate`, `setFocused`, `send('session.focus')`. The fleet's `select` did the
first and the third, **skipping `setFocused`**. Since `PanelHost` reads `focused ?? active`, the
stale `focusedSid` took precedence over the right tab: the panels stayed filtered by the
previous session. And since the fleet had already switched the active tab, clicking it became a no-op.

Diagnosis done on the live instance, in layers, instead of by guesswork: database (4 panels there) →
the daemon's `hello` (all 4 reach the client) → DOM (`no panels`), which isolated the problem in the UI. The
difference between clicking in the fleet and clicking the tab was what pointed to the cause.

Fixed by making both routes equal, with a test that fails if `setFocused` disappears again. The
underlying fragility is recorded: **two sources of truth for focus**, and `PanelHost`
preferring the one that can go stale. F10's `MANUAL-CHECKS.md` already anticipated this ("If that wiring
changes, drop the fallback in PanelHost.tsx").

## Ask and activity feed removed (C1/C3/C4/C5 → 2.0.0)

Operator decision, executed by a subagent: **−2443 lines**, 646 tests green. The model
asks in its own session — the question already appears in the terminal the operator is reading, and
intercepting it cost a tool, a table, four protocol messages and a whole skill to
move the question a few centimeters on the screen. The feed went by the same criterion: it repeated, without adding,
what the terminal already showed.

**Still standing, and this was the task's risk**: the taskbar stays, with the mirror chips
(`permission`/`elicitation`, which the TUI asks for and it only reflects) and the watchdog chip. Also staying are
`Session.activity` (which feeds the watchdog and the fleet — nothing to do with the feed) and C1's
reconnection ring.

The `asks` and `events` tables **remain in the schema**, with no writer or reader: dropping them is a
destructive migration, and F28's rule is that automatic rollback does not cross one.

**Two contradictions I left in the contracts myself**, pointed out by the agent and closed afterwards:
C3's body still said `layoutSuggest: "auto"|"ask"|"off"` with default `ask` (against its own
2.0.0 changelog), and C5 ordered expiring asks at boot and required `actor` in `events` — policies for
things that no longer exist. A good reminder that a contract bump has a body, not only a changelog.

**Side consequence**: `scripts/feedback-report.sh` was deleted (3 of the 4 queries read
`events`; with no writer it would report zero forever). The feedback channel is F24 + the triage
skill.

## The test that measured the machine

F13's `hot-reloads` waited for `fs.watch` to deliver within a ceiling. I had already raised that
ceiling from 5s to 15s once; it blew 15s too, with load 7.97 and 10 live `claude` — and
passed in **24ms** in isolation. Raising it again would be admitting that the test measures the machine.

Replaced with a seam (`notifyChanged`) that fires the same reload path the watcher
fires, without depending on the OS delivery. The claim under test is still "a change in
`config.json` reloads the policy"; what went away was the wait.

I wrote a negative assertion along with it ("a change in another file does not reload") and it **failed for
being wrong**: the real watcher is still active in the test, so writing to `config.json` reloads
anyway and the assertion raced against it. Removed — testing it would require silencing the watcher,
more seam than the claim is worth.

## Bottom dock removed (C6 2.0.0)

Operator decision: the dock only had information he did not read. Out went git (F11), resources (F16) and
the runners **tab** — **−4124 lines**, 582 tests green. The runner executor and `action.invoke`
stayed.

**Declared consequence, not hidden**: a `target:"shell"` action now runs **with no output
surface**. Either it gets one, or it becomes blind execution. It is in C6's changelog.

What almost died along with it and did not: `treeStats`/`parsePs` lived in `metrics/ps.ts` and are what
measures the RAM freed on park. The agent moved them to `platform/` instead of deleting them, and took the tree's
edge tests along.

Compatibility handled in both directions: a persisted panel with `placement:"bottom"` is read as
`context` at boot, and an unknown `placement_hint` falls into `context` — an old database does not lose a panel,
an old model does not break.

**Four things I left broken and the agent pointed out**: the C1 and C3 headers never went up
to 2.1.0 (only the changelog did — the second time I have done this in this session), C1's body still
declared `git.*` and `metrics.*`, C4 still had `MetricsRow`, and C6's body still listed
`leader+j/g/m` and a whole paragraph on runners. All closed afterwards.

**Left outdated on purpose**: `docs/features/F11` and `F16` describe surfaces that no longer
exist. They are a record of what was built.

## F34 — desktop app (2026-12-10)

**Operator decision**: the product is an Electron app, TypeScript end to end. The app is the
parent process; today's daemon runs as a child (`utilityProcess`) and dies with it. The requirement
that the session survive the app closing was dropped — what still holds is the durable state
(`--resume`). This revokes decision 1 of `01-ARCHITECTURE.md` ("never Electron by default").

Assessed and discarded, with measurement or research: Tauri v2 (the system WebKit hurts xterm.js
WebGL on macOS and Linux), native UI (a gain of ~1 frame in a 45 ms pipeline; MCP Apps require a
web engine either way), daemon in Go (started and abandoned the same day: with Electron
bringing Node along, the rewrite only bought headroom nobody would feel).

**`better-sqlite3` 11 → 13.** 11 does not compile against Electron 45's V8; 13 is N-API and ships
prebuilds, so the same binary loads in Node 22 and in Electron, and nothing is recompiled at
packaging. It left `pnpm.onlyBuiltDependencies` for the same reason.

**Validated on this machine (macOS arm64, unsigned build)**: `pnpm -w build` + `pnpm -w test`
(879 tests); 154 MB `.dmg`; the packaged app brings up the daemon in an isolated `AUGDECK_HOME`, serves the
UI from the resources and, on quit, leaves no process behind (checked by pid). A session with a fake `AUGDECK_CMD`,
persistence after restart and reuse of an already running daemon were demonstrated by the agent, not
repeated by the orchestrator.

**Not verified**: shortcuts with hands on the keyboard (acceptance 6); the confirmation dialog on quit;
Windows and Linux (never run, nor the `desktop` job in `release.yml`); signing, notarization and
end-to-end auto-update (they depend on credentials and on two published releases).

## Pre-publication review (2026-12-10)

Three read-only reviews (daemon design, UI design, name and open-source readiness) ran before
going public. What was acted on, on `f34/desktop-app`:

- **C1 2.6.0 — loopback origin only.** `/ws` and every HTTP route refuse a non-loopback `Origin`
  (including `null`) or `Host` with `403`. Before, the upgrade checked only the path, so any page in
  the operator's browser could create a session and type into it. Confirmed on the packaged app.
  **Consequence, undecided:** a browser reaching the daemon through `tailscale serve --bg
  localhost:7777` now gets `403`, because its origin is the tailnet name. Either an explicit
  allowlist or the C1 remote listener has to exist before an autonomous machine upgrades.
- **Three UI bugs fixed**, each with a test that failed first: a pinned panel sent actions for the
  focused session instead of its owner; a daemon `error` was stored and never shown, so a failed
  `session.create` left the dialog pending; `hello.keybindings` never reached the shell. Limit: C1's
  `error` carries no `reqId` for `session.create`, so the dialog takes any error that arrives while
  a create is pending.
- `notes/claude-code-update-2026-12.md` compares Claude Code 2.1.341 with what the architecture
  assumed at 2.1.220: what broke, what is new for third parties, ranked opportunities.
- **Libraries at their latest**, in two steps with the suite green after each: TypeScript 7,
  vitest 5, zod 4, hono 5, React 19, vite 8, xterm 6 on both sides, mermaid 12. Kept back with a
  reason in the stack table of `02-CONVENTIONS.md`: `dockview@3`, `preact@10`, `jsdom@29`,
  `@types/node@22`. Costs measured: the main UI chunk is 378 kB gzip (was 339), the time until the
  page shows `connected` is 97 ms (was 80), the tool schemas the model reads are 32.0 kB (was
  29.1). Gains: the headless mirror holds 12 MB less after a 1 MB burst, a diff mounts 20% faster.
  xterm 6 no longer sends word motion on Alt+arrow, so `terminal/xterm.ts` does. New tests pin the
  snapshot round trip (`daemon/test/mirror.test.ts`) and the loading of a layout saved by dockview
  3.2 (`ui/test/shell/layout-compat.test.tsx`). Known and not fixed: a snapshot does not carry
  scroll-region margins; the gates harness runs with WebGL off.

Publication is one parentless commit of this tree, built with `git commit-tree` on a local
`public/main`; the earlier history is not published. Checked on it: one commit, same tree,
gitleaks clean.

## F35 — feedback reports become GitHub issues (2026-12-11)

A report filed through `ui_feedback` no longer leaves by a push to a repository of the
operator's. The status line shows `N reports to file`; the list offers each one as a prefilled
GitHub issue, a search for its id, or a dismissal. C1 2.7.0, C3 3.2.1, C5 2.5.0, C6 2.4.0.

- **Removed**: the git sink (`sync.ts`, `feedback.repo`, `feedback.branch`, flush timers) and the
  `feedback-triage` skill that read it. A `feedback-sink/` clone already in a home is left alone;
  rows marked `synced` stay and are never offered. Config is now `feedback.issues`: absent → the
  project's repository, `"owner/name"` → that one, `false` → never offered.
- **The public text is a subset**: no host, repository name, cwd hash or session ids. Checked on
  the packaged app with two reports filed through the real MCP endpoint, text decoded and read.
- **The link limit is 4000 characters, from a measurement, not from a document.** Signed out,
  github.com answers `500` to a new-issue link of 6951 characters, and past roughly 4300
  characters of percent-encoded text its login redirect drops the link, so the form comes back
  empty after signing in. The first limit, 7000, passed every test and would have failed there.
  Signed in was not measured.
- **Opening resolves the report.** The daemon cannot see whether the form was submitted, so the
  status is `opened`, and a report closed without submitting is gone from the list. Its row and
  text stay in `state.db`.
- **Human check, not done:** "Review on GitHub" from the desktop app opens the system browser on
  a filled form. Seen instead: the list, the count and Dismiss, in the packaged app.
- An unattended machine now accumulates reports until someone opens its UI. Filing through the
  API with the operator's own token would lift that; not built.

## Known gaps, deferred on purpose

1. **Panel pin is read-only.** F10 asks for a pin button, but C1 has no
   client→server message to change it — `pin` only arrives via `ui_panel_upsert` (C3). The agent
   rightly did not invent a transport. **Deferred**: today nothing closes a panel automatically,
   so pin has no functional consequence. When automatic cleanup comes in (F13/F18), bump
   C1 with `panel.pin { panelId, sid, pin }` and wire the button.
2. **`placement: "sidebar"` falls into `context`.** The `sidebar` pane belongs to F07 (fleet); panels with
   that hint are hosted in `context` so they do not disappear. Fidelity to the hint would require F07 to
   mount a `PanelHost placement="sidebar"` sharing the dock with the fleet — not worth it for the MVP.
3. **Diff is not virtualized** (only the table is, per F10). A 10k-line diff would require a
   per-file/hunk truncation policy, which nobody specified.

## Scope added to F12 (decide at the Phase 3 dispatch)

Consequence of C1 1.2.0 — none of this exists today and M3 depends on it:

1. `layout.save` handler + layout store + `snapshotProvider('layouts')`, serving the
   `json` in `hello`. It can live in `persist/**` (the fan-out of `handle` allows it).
2. Read `${AUGDECK_HOME}/keybindings.json` at boot and serve it in `hello.keybindings`.

Until then `hello.layouts` goes out empty and `hello.keybindings` goes out `null` — the UI falls back to the defaults,
which is the correct behavior, it just does not restore anything.

## Worktrees

One per agent, in a sibling directory of the main checkout. Merges always done by the
orchestrator. Phase 1 integrated in the order F06 → F08 → F03 → F04 → F02, without a single conflict —
a direct result of the `seams.ts` seams and the factories: no agent needed to touch a
shared file. The three seam lines (`bus.bindRuntime`, and before that the
pty/registry factories) were written by me, in `server.ts`.

Phase 1b in flight: **F05** (`f05/terminal-view`).

## How to validate (any phase)

```bash
export PATH="$HOME/.nvm/versions/node/v22.17.1/bin:$PATH"
pnpm i && pnpm -w build && pnpm -w test
pnpm dev   # daemon :7777 + UI :5173
```
