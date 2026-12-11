# F28 — Auto-update

> **Removed in the pre-publication cut** (C5 3.0.0): `packages/daemon/src/update/**`, `update.auto` and `update.url`, `scripts/release.mjs`, `~/.augdeck/versions/`, the release tarballs and their job in `release.yml` are gone; the desktop app updates itself through `electron-updater` (F34).

Phase: 5 · Depends on: F26 (the per-platform binaries) · Contracts: no bump
Ownership: `.github/workflows/release.yml`, `packages/daemon/src/update/**`

## Goal

Two of the three machines are autonomous. They have to update themselves, with no clone, no build and
without anyone logging into them.

## How it works

**Publishing** — a release is a **deliberate act**: whoever decides to cut it creates and documents the release
on GitHub, and that is what triggers the build. Nothing is published per commit. The workflow then verifies
(`build`+`typecheck`+`test` on the tag), builds the 4 targets and attaches the `.tar.gz` + `.sha256` **to the
release that already exists** — the notes are written by whoever cut it, not generated.

Targets: `darwin-arm64`, `darwin-x64`, `linux-x64`, `win-x64`. A new arch comes in when there is a
machine that needs it, not before.

**Updating — at start, and only at start.** With no live session at boot, there is nothing to protect:

1. Queries the latest release. **2s cap, fail open**: no network, the current version starts. An update
   can never be the reason the machine does not come up.
2. If there is a new version: downloads the artifact for its `(os, arch)` — **authenticated** (`gh` / token,
   like the rest of the access to the repo), so there is no public artifact nor a separate signing
   story; the checksum stays only as a guard against a truncated download. Swaps the binary and
   re-execs itself. On Windows the file in use is locked: renames the
   current one to `.old`, moves the new one in, re-execs, deletes the `.old` on the next boot.
3. If the new version does not become healthy (`/healthz`), goes back to the previous one and **quarantines
   the bad one** — without that the next boot downgrades exactly to the broken binary, in a loop.

**The front end is hot, and it comes for free.** The daemon now serves the UI build (today Vite serves it;
it is the only new step, and it lands in `server.ts` — the orchestrator's seam, not the agent's).

Serving the UI from GitHub Pages was **tested and dropped**: from an HTTPS origin, Chrome blocks
`ws://127.0.0.1` and `http://127.0.0.1` **before issuing any request** — zero reached the
server, even with full CORS and `Access-Control-Allow-Private-Network: true`. It is not PNA, which a
header on the daemon would solve; it is origin blocking. Pages is forced HTTPS, so no
external hosting serves this UI without TLS on the daemon itself — a big apparatus for zero gain. `hello` already carries `serverVersion`: the page keeps the value it
loaded with and reloads itself when a different one arrives. No new message in C1.

**Config** (`~/.augdeck/config.json`): `{ "update": { "auto": true } }` — `false` turns it off
completely, including the network query. Autonomous ones on, the active one as the operator prefers.

## The only trap

Rollback across a migration: the old build **refuses** a database whose `user_version` goes past
the highest migration it carries (C5 policy 8 — logs both versions and exits with 78 before opening
a port), additive or not. So automatic rollback only crosses a migration if the updater kept the
copy of the database from before it and restores it; without a copy, the updater refuses and calls the operator.

Switching versions is rewriting `~/.augdeck/service/current.json` (the pointer the autostart
launcher reads) and restarting: the OS unit never names a version, so neither update nor rollback
needs an elevated shell on Windows.

## Acceptance

1. No network: the daemon starts on the current version, with at most ~2s of delay.
2. New release: downloads, validates the checksum, re-execs, and `/healthz` reports the new version.
3. Wrong checksum: refuses, starts on the current version, reports.
4. A new version that does not come up: goes back to the previous one and the next boot does **not** downgrade to the same one.
5. Front end: with the daemon updated, the open tab reloads itself and the terminal reconnects.
6. `auto: false`: no network call.
