# F16 — Resources panel (RSS/uptime per session + actions)

Phase: 4 · Depends on: F03, F04 (F13 for the park button) · Parallel with: F13, F17, F18
Contracts: C1 (metrics.update, session.park/kill), C4 (MetricsRow) · Ownership: `packages/daemon/src/metrics/**`, `packages/ui/src/resources/**`

## Goal

Make the footprint visible and actionable — who eats RAM, how many processes, and buttons to act. No cost when the panel is closed.

## Spec

- **On-demand daemon sampler**: only samples while ≥1 client declares interest (message `metrics.watch {on:boolean}` — C1 ADDITION already approved: include it in shared/protocol and fixtures; the orchestrator bumps C1 to 1.1.0 in this merge). 5s interval.
- Per session: process tree from the PTY's pid (parse `ps -o pid=,ppid=,rss=`; sum RSS; count processes — catches child stdio MCPs), uptime, scrollbackBytes (PtyManager), state. `contextPct`/`costUsd`: fill in only if available from an already existing source (hook payloads); otherwise omit (the UI shows "—"). Do NOT create a new integration for this.
- UI (bottom panel "Resources", `leader+r`): table per session (name, state, RSS, procs, uptime, scrollback, context, cost) + total row + daemon total (`process.memoryUsage().rss`); per-row actions: park (if F13), kill (confirm), focus. Sort by RSS desc.
- Soft warning: a row with RSS > 1.5GB highlights in yellow.

## Acceptance

1. RSS values match an independent enumeration of the tree (recursive `pgrep -P` +
   `ps -o rss=`) within ±20% (manual validation reported). Do **not** compare with Activity
   Monitor: its "Memory" column is `phys_footprint`, not RSS, and diverges by 100%+ on
   idle processes because of compressed memory. Measured in F16: same tree, `ps rss`
   150MB vs AM 350MB. Switching the sampler to footprint would cost `top -l 2` per process (~2s
   per sample), unworkable at a 5s interval.
2. Panel closed → zero sampling (the log confirms; daemon CPU unchanged).
3. A session with stdio MCPs configured shows procCount > 1.
4. Kill from the UI: confirm → process dies → state `dead` → row updates.
5. Unit: `ps` parser with fixtures (tree with grandchildren).
