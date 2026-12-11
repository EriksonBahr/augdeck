# F03 — WebSocket bus (daemon server + UI client/store)

Phase: 1 · Depends on: F01 · Parallel with: F02, F04, F06, F08
Contracts: **C1 (full implementation)**, C4 (Session shape in the store) · Ownership: `packages/daemon/src/bus/**`, `packages/ui/src/state/**`

## Goal

Implement C1 on both sides: multiplexed WS server in the daemon (with coalescing/backpressure) and client + zustand store in the UI. It is the backbone — be thorough with tests.

## Spec (daemon)

- `Bus`: client registry; `publish(t, data)` (broadcast with global seq), `sendTo(client, ...)`; in-memory ring of 5k events for reconnection replay (`hello.client.lastSeq`).
- Client→server message dispatcher with zod (C1): routes to registrable handlers (`bus.handle("session.create", fn)`) — future features plug in here without touching the bus.
- PTY integration (uses F02 if available; otherwise, a mocked `PtyLike` interface): `attach` → `attach.ok` with snapshot; binary frames `0x01|streamId|bytes` with **16ms coalescing** per session and **backpressure** (bufferedAmount>4MB → drop + `pty.gap` + `pty.snapshot` on drain); `pty.input`/`pty.resize` → PtyManager; a session without a viewer receives no frames.
- `hello` builds the snapshot by calling registered providers (`bus.snapshotProvider("sessions", fn)`).

## Spec (UI)

- `ws-client.ts`: connection, reconnection with backoff + `lastSeq`, zod parse/validation, send queue while disconnected (except pty.input — discard).
- Zustand store (`state/store.ts`): `sessions: Map`, `asks`, `panels`, `activity` (ring 500), `gitStatus`, `metrics`, `connection`; reducers per server→client message (full C1); memoized selectors (sorted tab list, pending asks, badge counts).
- Imperative API for components: `actions.attach(sid, dims)`, `actions.input(sid, data)`, `actions.resolveAsk(...)`, etc. (1:1 with C1 client→server).

## Acceptance

1. C1 fixtures (shared) pass on both sides (parse + roundtrip).
2. Integration test: 2 WS clients connected; `publish` reaches both; a dropped client reconnects with `lastSeq` and receives what it missed (within the ring).
3. Fake PTY emitting 10MB fast: frames arrive coalesced, and with a slow client (paused socket) `pty.gap` + snapshot happen — no OOM (daemon heap stable).
4. Store: apply a golden sequence of events → expected final state (table test).
