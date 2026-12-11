# 00 — Orchestration Protocol

You (the orchestrator) build AugDeck by dispatching subagents, **one per feature**, following phases with integration gates. This file is your operating manual.

## Golden rule of context (token economy)

- **You read**: this whole file, `01-ARCHITECTURE.md`, `02-CONVENTIONS.md` and the 6 contracts. Of the features, read only the header (Phase/Depends/Ownership) — the body, only when dispatching/validating that feature.
- **Subagent reads**: `02-CONVENTIONS.md` + the contracts listed in its feature's header + its feature file. **Nothing beyond that.** Do not let a subagent read `01-ARCHITECTURE.md` or other features — everything it needs is in its own file; if it is not, the defect is in the doc and you are the one who fixes it.

## Initial setup (you yourself, before any dispatch)

1. `git init` if needed; initial commit with `docs/`.
2. Run **Phase 0 (F01) yourself or with 1 synchronous subagent** — everything else depends on it.
3. After each phase: merge, run the gate, commit. Only advance on a green gate.

## Dependency graph

```mermaid
graph TD
  F01[F01 scaffold+shared] --> F02[F02 daemon-pty] & F03[F03 ws-bus] & F04[F04 ui-shell] & F06[F06 hooks-plugin] & F08[F08 mcp-server]
  F02 & F03 & F04 --> F05[F05 terminal-view]
  F03 & F04 & F06 --> F07[F07 session-state]
  F04 & F08 --> F09[F09 taskbar]
  F04 & F08 --> F10[F10 native-panels]
  F03 & F04 --> F11[F11 git-panel]
  F02 & F04 & F08 --> F12[F12 persistence]
  F07 & F12 --> F13[F13 parking]
  F07 --> F14[F14 notifications]
  F08 --> F15[F15 skill]
  F03 & F04 --> F16[F16 resources]
  F10 --> F17[F17 appbridge]
  F04 & F08 --> F18[F18 layouts]
  F05 & F08 & F10 --> F20[F20 actions-runners]
  F09 & F12 & F18 --> F19[F19 adaptive-profile]
```

## Phases and parallelism

| Phase | Features (parallel to each other) | Gate at the end |
|---|---|---|
| 0 | F01 | M0 |
| 1 | F02, F03, F04, F06, F08 (up to 5 agents) | — |
| 1b | F05 (integrates 02+03+04) | **M1** |
| 2 | F07, F09, F10, F15(draft) | **M2** |
| 3 | F11, F12, F14 | **M3** |
| 4 | F13, F16, F17, F18, F20, F23, F24, F15(refinement) | **M4** |
| 5 (post-MVP) | **F26 (multiplatform) first**, then F28 (auto-update), F22 (applets-lite) and F25 (federation) | — |
| 5 (post-MVP, gated) | F19 — only with ≥1 week of real MVP data | — |

Estimated effort per feature (for budgeting): S = F13, F14, F15 · M = F01, F02, F06, F07, F09, F11, F16, F18, F19, F23, F24 · L = F03, F04, F05, F08, F10, F12, F17, F20, F22, F25.

**Why F26 comes before everything in phase 5**: the operator's main machine is Windows and has never
run the product. Federating (F25) three machines one of which does not run it, or building applets (F22)
whose `collect` only works in bash, is stacking on top of an unverified floor.

**Why F25 waits for M4**: federating multiplies the value of the taskbar, states and resources — the
surfaces it groups. Federating empty panels proves nothing. **M4 closed on 2026-08-03**,
so F25 is unblocked.

## MVP cut (to collect real feedback)

**MVP = F01–F10 + F15(draft) + F12 + F14** — that is: Phases 0, 1, 1b and 2 complete + Phase 3 **without F11**. Left out of the MVP: F11 (git panel), F13 (parking), F16 (resources), F17 (html/iframes), F18 (named layouts), F20 (actions/runners) and the F15 refinement.

Rationale: the MVP must prove the thesis (UI declared by the model + absorbing the fleet) in real use — and the target users run multi-day prompts, so persistence (F12) and out-of-focus notification (F14) are a precondition for adoption, not polish. Git/parking/resources/layouts are delightful but do not change the thesis verdict.

MVP gate: M0 + M1 + M2 in full + the M3 items except the git panel one. ~~Feedback instrumentation via the `events` table~~ — the table and `scripts/feedback-report.sh` left with the activity feed (C1 2.0.0). The feedback channel today is **F24**: the model files with `ui_feedback` and triage is the `feedback-triage` skill.

## Gates (smoke tests — you run them manually)

**M0** — `pnpm i && pnpm -w build && pnpm -w test` green; `pnpm dev` brings up daemon (:7777) and UI (:5173); UI shows "connected, 0 sessions".

**M1 — live terminal** — Create 2 tabs through the UI running real `claude`; TUI renders correctly (colors/cursor); `leader+1/2` switches tab with screen replay; resize works; daemon log shows hooks `SessionStart`/`UserPromptSubmit`/`Stop` arriving; `/mcp` inside the session lists the `augdeck` server connected.

**M2 — live session** — Tab badge changes on its own (⋯ during a turn, ● on permission, unread dot after an unfocused Stop); ask Claude "ask me X with ui_ask" → chip on the taskbar → answer by keyboard → answer arrives as tool result; ask for a diagram → mermaid panel renders; `tasks` panel updates without flicker.

**M3 — operable** — `kill -9` on the daemon + restart: tabs, panels, layout and scrollback come back; focusing a dead tab → `--resume` continues the conversation (ask "what did I ask before?"); editing a file → git panel updates <1s; unfocused window + ask → clickable OS notification.

**M4 — fleet** — Idle session parks by policy and resumes on focus <5s; resources panel with plausible per-session RSS; named layouts switch without breaking the terminal; interactive `html` panel runs in a sandboxed iframe with no network; skill passes the 3 F15 scenarios.

## Dispatch template (copy, fill in, send to the subagent)

```
You implement ONE feature of the AugDeck project (pnpm monorepo at <ROOT>).
Read, in this order, and NOTHING beyond this:
1. docs/02-CONVENTIONS.md
2. docs/contracts/<contracts from the feature header>
3. docs/features/<FXX-file>.md

Inviolable rules:
- Only create/edit files inside your feature's "Ownership" paths.
- Contracts are law. If a contract is wrong, ambiguous or insufficient: STOP and report — do not "fix" it or work around it.
- Do not add dependencies outside the CONVENTIONS list (exceptions listed in the feature itself).
- Deliverable: code + passing vitest tests + each "Acceptance" item demonstrated.

Mandatory final report: what you did; how to validate in ≤3 commands; deviations/pending items/risks.
```

Dispatch with isolation: 1 worktree per agent in parallel (`git worktree add`), merge always done by you, in the order of least conflict (daemon → shared → ui).

## Orchestrator rules

1. **Contracts are law and only you edit them.** Contract change = version bump in the header + changelog in the footer + grep of consumers + dispatch of fix agents. Never let two agents "negotiate" a contract between themselves.
2. **Ownership resolves conflicts.** Two agents needing the same file = your planning error; re-partition before dispatching.
3. **A blocked subagent stops and reports** — rework the doc and re-dispatch; do not let it improvise.
4. **Validate it yourself.** Run each feature's "Acceptance" commands before merging. An agent report is not evidence.
5. Maintain `docs/STATUS.md` (create it on the first dispatch): feature × state table (pending/dispatched/merged/validated) + decisions taken + approved contract deviations.
6. `claude` must be on the PATH for the M1+ validations (real sessions). For automated tests, the daemon accepts a fake `AUGDECK_CMD` — but the gate is with real `claude`.

## Known risks (where subagents usually get it wrong)

- **xterm.js**: use the scoped `@xterm/*` packages (the old `xterm-*` ones are deprecated); the WebGL addon needs an explicit dispose on unmount.
- **node-pty**: native module — needs a rebuild if the Node version changes; pin Node 22.
- **Claude Code plugin structure**: validate against the official docs (code.claude.com/docs/en/plugins) before assuming manifest names — the instruction is already in F06.
- **Hooks can never block/break the session**: the shim is fire-and-forget with `--max-time 2` and `|| true` (C2).
- **MCP**: a single shared HTTP server; never stdio per session (it would multiply processes).
- **Claude Code's transcript format is unstable**: no feature may parse the transcript except where the doc explicitly allows it (best-effort preview in F07).
