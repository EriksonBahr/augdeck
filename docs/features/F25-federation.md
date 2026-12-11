# F25 — Federation in the viewer (1 UI, N daemons)

Phase: 5 (after M4) · Depends on: F05, F07, F09, F16 (grouped surfaces) · **Unblocked**: M4 closed on 2026-08-03
Contracts: C1 **1.13.0** (bumped; `hello.daemonId`/`hostName` already implemented, remote auth declared) · New config: `~/.augdeck/remotes.json`
Ownership: `packages/ui/src/remotes/**` (connection pool), `packages/daemon/src/auth/**` (the
`attachRemoteListener` seam already created and called by `server.ts` — the agent fills it in, does not wire it).
The grouping points in fleet/taskbar/resources (F07/F09/F16, already merged) and the
`(daemonId, streamId)` in `ui/src/state/pty-stream.ts` are **integrated by the orchestrator at
merge**: they are files with other owners, and it is my planning error if two agents need
them at the same time. If the slice grows, I re-partition into a second agent with those paths.

## Goal

The operator's real use case: 3 PCs with a daemon, 1 used actively and 2 running Claude autonomously. Each daemon remains an island (localhost, untouched); federation happens **in the viewer**: the active PC's UI connects to the N daemons and unifies fleet, taskbar and counters. A session without a viewer is already the daemon's normal mode — the autonomous PCs do not need an open browser.

## Principles

1. **One direction**: the viewer dials the daemons; a daemon never dials anywhere. "Active" = whoever opened the browser; no election, no primary, multi-viewer allowed.
2. **Assumed transport: Tailscale** (`tailscale serve --bg localhost:7777` on each machine; TLS + restricted to the tailnet; **Funnel forbidden**). The app stays transport-agnostic: any URL that delivers WSS works (ssh -L as a documented fallback). Zero network code in the daemon.
3. **No central state**: no sync between daemons, no coordination server. The UI subscribes to N streams; panels/asks/DB keep living on each machine.
4. Out of scope (rejected): daemon↔daemon mesh, session migration between machines (the conversation lives on its own filesystem), automatic discovery, multi-user auth, public exposure.

## Spec

- **`remotes.json`**: `{ "remotes": [{ "name": "pc2", "url": "wss://pc2.tailXXXX.ts.net/ws", "token": "..." }] }`. Absent = current behavior (local only), zero regression.
- **`daemonId`**: generated once and persisted in `kv` under `daemon.id`; `hello` gains
  `{ daemonId, hostName }`. **Already implemented and verified** (stable across restarts, distinct
  between daemons) — what is missing is the UI using it. `hostName` is a label: two daemons on the same machine
  report the same name, so it is never a key.
- **Three things in the protocol are per connection, and treating them as global corrupts data
  silently** (C1 1.13.0 lists all three):
  - The reconnection `lastSeq` is per `daemonId` — `seq` is the counter of a single daemon.
  - `ptyStreams.bindStream(streamId, sid)` is global today; with N daemons two `attach.ok`
    deliver the same id and PTY bytes from one machine land in another's terminal. The binding
    has to be `(daemonId, streamId)`.
  - `sid` is not unique across machines: every store, map and selector key is `(daemonId, sid)`.
- **Messages that cannot cross machines**: `session.lookup` (the conversation lives on that
  PC's filesystem).
- **Auth** (C1 1.13.0, a layer on top of the tailnet's TLS). The intent is the original one — loopback free,
  remote with a token, `/mcp` and `/hooks` never remote, `/healthz` open — but the **mechanism
  changed during validation**, because the peer-address rule does not work under the transport that
  this feature assumes:
  - `tailscale serve --bg localhost:7777` is a reverse proxy that runs **on the machine itself**.
    Every tailnet connection reaches the daemon coming from `127.0.0.1`. A "loopback skips the
    token" test lets in exactly who it should block — and would let remote `/mcp` in along with it, which is
    tool execution one `curl` away inside the tailnet.
  - Adopted mechanism: **separate listener**. The local listener (`127.0.0.1:${AUGDECK_PORT}`)
    stays identical to today's, no token. A second listener only exists when `auth.token`
    is in the config, and it serves **only** `/ws` (with `?token=`) and `/healthz`; `/mcp` and `/hooks`
    answer 404 on it **always**, with or without a token. The proxy points to the remote port.
  - Token in `~/.augdeck/config.json` (`auth.token`, generated on first boot if absent),
    compared in constant time; absent or wrong closes the handshake without detailing the reason.
- **Pool in the UI**: default local connection + one per remote; reconnection with backoff per remote, independent; remote offline = the group fades in the fleet (does not disappear), rehydrates via `hello` when it comes back.
- **Fleet grouped by machine _on top of_ the grouping by cwd that already exists.** The fleet today groups
  by `cwd` (`ui/src/fleet/groups.ts`), and two PCs have `/home/u/project` without it being the same place:
  grouping by path alone **silently merges sessions from different machines**. The group
  key becomes `(daemonId, cwd)`, with the machine as the outer level. Group header with name
  + aggregate of states (● if any session in the group needs you; counter of
  working/unread). Ordering: needs_you > working > rest; local first on a tie.
- **Unified taskbar**: chips from all machines with an origin tag; answering resolves on the owning daemon. Keyboard navigation unchanged (C6).
- **Counters/notifications/favicon**: summed over all daemons; notification remains the viewer's responsibility (PCs without a browser = mute, which is what we want).
- **Resources (F16)**: `metrics.watch` per daemon; the table gains grouping by machine + grand total.
- **Remote terminal**: attach/replay/resize identical (the protocol already covers it); follow-focused applies per daemon.
- Palette: sessions from all machines ("pc2 · api"); global MRU.

## Acceptance

1. 2 real daemons in the tests, the second on an **alternate port on the same machine** (its own
   `AUGDECK_HOME`, so as not to share `daemon.id`): the fleet shows 2 groups with sessions from both. The
   validation with a **real remote machine via `tailscale serve`** is mandatory but **cannot be
   automated here** — there is no tailscale and no second machine in this run, so it goes to
   the human checklist and the acceptance only closes when the operator runs it.
2. `ui_ask` fired on the remote daemon → chip on the unified taskbar with the machine tag → answer by keyboard → tool result arrives at the right remote session.
3. Remote terminal attach: intact replay, fluid typing, follow-focused resize.
4. Kill the remote daemon: the group fades, local stays intact; bring it back → rehydrates on its own (hello), pending asks reappear.
5. Auth: remote `/ws` without a token or with a wrong token → refused; remote `/mcp` and `/hooks` → refused even with a token; on loopback everything works without a token; the whole single-daemon suite stays green without `remotes.json`.
6. `daemonId` stable across restarts; two daemons never collide. **Already validated** (2026-08-03):
   the same `AUGDECK_HOME` reopened returns `pjifO2meHY3rJEKYjo_Wp` both times, and a different
   home returns `VqE3unkfOi3cb-cEBKF-C`.
8. **Zero single-daemon regression**: without `remotes.json`, the whole suite stays green and the
   daemon opens no listener other than the local one.
9. Two PCs with the **same project path** show up as two groups, not one. It is the case that
   grouping by cwd alone gets wrong.
7. Docs: a setup section in the product README — 2 commands per machine (tailscale serve + token) and the example `remotes.json`.
