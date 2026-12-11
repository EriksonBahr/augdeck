# F26 — Multiplatform (Windows, macOS, Linux)

> **Its autostart part was removed in the pre-publication cut** (C2 2.0.0, C5 3.0.0): `scripts/install.mjs`, `update.mjs`, `service.mjs`, `launcher.mjs`, the login units they wrote and `<home>/service/` are gone, and with them sections 2 and 5 and acceptance 4; nothing generates `hooks.json`, which names the extensionless `hooks/shim` on every OS (audit item 1). The shims, the platform layer and the rest stay.

Phase: 5 · **High priority** — comes before F25 and F22 in the queue
Depends on: nothing new · Blocks: F25 (the operator's main machine is the one that has run it least)
Contracts: C2 **1.3.0** (native shim per OS, textual bump) · Ownership: `plugin/hooks/**`, `scripts/**`, `packages/daemon/src/platform/**`
Audit that originated the spec: 2026-08-03, on that day's `main`.

## Goal

The operator's **main machine is Windows**; this one is macOS; the third is Ubuntu. Everything that has been
validated so far — M0 to M4, every measurement, every gate — ran **only on macOS**. AugDeck is not
multiplatform by accident: it is unix with luck.

This feature adds no capability at all. It turns "probably works" into
"measured on all three", and the success criterion is M1+M2 running on Windows.

## Audit — redone on 2026-08-04, after Windows ran

The first audit was from 2026-08-03 and **went stale**: the operator ran it on Windows and his commits
closed half the list. Re-audited in the code, item by item.

**Already resolved, on `main`:**

| # | What it was | How it was closed |
|---|---|---|
| 1 | `shim.sh` + `hooks.json` bash only | `hooks.json` calls `"…/hooks/shim"` **with no extension**: on unix it resolves via the shebang, on Windows via `PATHEXT` → `shim.cmd`. One config file for all three (`30fde66`) |
| 2 | `basename(cmd) === 'claude'` | resolution via `PATHEXT` (`9d7158f`) |
| 7 | unix paths | Windows absolute cwd accepted (`6130214`), claude's projects directory resolved (`cf9edca`), PTY chunks coerced to bytes (`ec7be9c`) |

And acceptance 2 **is already measured**: hook shim p50 **29ms on Windows** against 10ms on macOS
(`docs/notes/perf-baseline.md`), well within the 200ms ceiling. The native shim per OS was the right
choice — node would have cost more than that just to boot.

**Missing, and it is the remaining scope of this feature:**

| # | Where | What breaks on Windows |
|---|---|---|
| 3 | `runners/manager.ts:98` | `process.env.SHELL ?? '/bin/bash'` with `['-lc']`. Every `target:"shell"` action (F20) and every applet `collect` (F22) dies |
| 4 | `metrics/collect.ts:11` | `run('ps', …)`. The resources panel (F16) is empty |
| 5 | `parking/parker.ts:149` | SIGTERM → grace → SIGKILL. On Windows signals do not go down the tree: park leaves grandchildren alive and the RAM does not come back |
| 6 | `scripts/*.sh` | `dev.sh`, `feedback-report.sh`, `smoke-hooks.sh` are still unix-only (dev/diagnostics, not the install path) |

## Spec

### 1. Native shim per OS — **not** node

Measured before deciding, and the measurement knocked down the first proposal (which was node on all
platforms, for uniformity). macOS, median of 10 runs:

| Shim | Median | Max |
|---|---|---|
| `/bin/sh` + `curl` (today's `shim.sh`) | **10ms** | 10ms |
| `node` (boot + fetch) | **40ms** | 70ms |

Node's boot is ~20ms of that. In a turn with 10 tool calls there are ~22 hook events: 40ms each
costs ~0.9s per turn against ~0.2s. Paying 4× on every event to have a single implementation is not
justified — and the cost would fall precisely on the machine with the least headroom.

- **Linux: already works, zero work.** Verified: `shim.sh` is pure POSIX and runs under
  `/bin/sh` (dash) unchanged, in both modes, at 10ms. The only change is switching the shebang to
  `#!/usr/bin/env sh`, so as not to depend on bash being installed.
- **macOS: nothing changes.**
- **Windows: `plugin/hooks/shim.cmd`** (already written, still to be measured), cmd.exe + `curl.exe`.
  `curl.exe` has been part of Windows since 10 1803. **PowerShell is the trap**: the startup
  of `powershell.exe` alone costs more than the whole acceptance budget, and `pwsh` is worse — hence
  cmd.exe.

One behavior difference, declared: `shim.sh` only emits stdout if the response starts with
`{`; the `.cmd` passes it straight through. With `curl -s` the output is the daemon's JSON or nothing, so the guard is
redundant — but if someday the daemon can respond with non-JSON text, the `.cmd` needs the guard
back.

**How `hooks.json` picks the shim.** A hook entry is a single command string, and we do not
depend on Claude Code supporting per-platform conditionals: `install.mjs` **generates**
`hooks.json` from a versioned template (`hooks.json.tmpl`), filling in the OS's shim.
A consequence to accept and document: a fresh clone needs to run `install.mjs` before the
hooks work. The generated `hooks.json` leaves git.

**Fallback**: if `curl.exe` does not exist on the machine (Windows earlier than 1803, or removed),
`install.mjs` detects it at install time and falls back to the node shim — which is still written, but
as plan B, not as the default. Failing at install time is acceptable; failing silently on the first
hook is not.

### 2. `scripts/install.mjs` and `scripts/update.mjs`

Node, cross-platform, **idempotent** (running twice does not duplicate the service or the unit). They detect
the OS and install the autostart:

- **macOS**: LaunchAgent in `~/Library/LaunchAgents`. Today's `install-launchd.sh` becomes internal
  code of the installer and disappears as a separate script.
- **Linux**: systemd **user** unit + `loginctl enable-linger <user>` — without linger the daemon
  dies on logout, which is exactly the use case of the two autonomous machines.
- **Windows**: Task Scheduler, `onlogon` trigger, with restart on failure
  (`schtasks /create ... /RL LIMITED` + `-RestartCount`).

`update.mjs`: `git pull` + `pnpm install` + `pnpm -w build` + service restart through the OS's
mechanism. Both report what they did, and do nothing silently.

### 3. Platform layer in the daemon (`daemon/src/platform/**`)

One module, not `if (process.platform)` scattered around:

- **Shell**: `powershell -NoProfile -NonInteractive -Command` on Windows, which the process table
  below runs through. Nothing in the daemon starts a unix login shell since the runners (F20) left
  in the pre-publication cut.
- **Claude command**: resolve `claude` / `claude.cmd` / `claude.exe`, and **fix audit item 2**
  — the "this is claude" detection cannot depend on the file suffix.
- **Process tree**: `ps` on unix; `Get-CimInstance Win32_Process` on Windows.
- **Tree kill**: signals on unix; `taskkill /T /F` on Windows.
- Paths via `path.join` wherever there is not the declared reason of item 7.

### 4. F16 — metrics on Windows

Windows branch of the sampler: `Get-CimInstance Win32_Process` gives `ProcessId`, `ParentProcessId` and
`WorkingSetSize`. **`MetricsRow` does not change** — it is the same C4 shape, and `WorkingSet` goes into
`rssBytes` as the closest analogue. `ps` stays on unix. As in F16, the sanity comparison
is against an independent enumeration, never against Task Manager (which shows
a different metric, the same mistake Activity Monitor already caused).

### 5. README

Installation per OS, each with **that OS's pitfall**:

- **macOS**: PATH order — `~/.local/bin` before nvm's bin, otherwise an old `claude` inside
  nvm masks the real one (it already cost an investigation in this project).
- **Linux**: `loginctl enable-linger`, without which the daemon dies on logout.
- **Windows**: `claude.cmd` only exists on the user's PATH and Task Scheduler runs with a different
  environment; and Windows Node resolves `.cmd` via `PATHEXT`, which is not inherited by default.

## Acceptance

1. **Full M1+M2 smoke on Windows** — an executable script in
   `docs/notes/windows-smoke.md`, written to be copied to the machine. It is not "it opens": the `claude` TUI has to render
   **correctly** in xterm via ConPTY — colors, cursor in the right position, and `resize` reflowing without
   corrupting the screen. Plus the whole M2: badge `idle→working→needs_you→idle`, `ui_ask` becoming a
   chip and answered with the keyboard only, mermaid panel rendering.
2. **Hooks on Windows: median <200ms** hook→`session.upsert`, measured the way the C2
   budget test measures (median, not worst case — an isolated event measures the machine's load). Record the
   number in the same table as macOS (10ms) and Linux. **Measure all three candidates on Windows**
   before settling: `shim.cmd`, and the node shim as plan B. If the `.cmd` comes close to `sh`
   (the expectation), node leaves the critical path for good.
3. The whole suite green on the implementer's local OS, and a **detailed human checklist** for the
   other two — step by step, with what to observe and what failing means.
4. `install.mjs` run twice in a row on each OS does not duplicate the service; `update.mjs` restarts
   and the daemon comes back with the sessions (C5's lazy boot still applies).
5. The resources panel on Windows shows plausible RSS and `procCount > 1`, matching an
   independent enumeration within ±20%.
6. Park on Windows **really gives back the RAM**: the whole tree disappears from `Win32_Process`, not just
   the root process.
7. A `target:"shell"` action runs on Windows via powershell, with the confirm showing the exact
   command — C3's consent does not change shape because of the OS.
8. No regression on macOS: the suite and `pnpm gate:m4` stay as they are today.

## Out of scope

- WSL as a separate target: if the operator uses WSL, it is Linux.
- Packaging an installer (`.msi`, `.pkg`, `.deb`). `install.mjs` assumes the cloned repo, which is the
  current way of running it.
- A Windows terminal that is not ConPTY (legacy winpty).
