# F02 — PtyManager (daemon)

Phase: 1 · Depends on: F01 · Parallel with: F03, F04, F06, F08
Contracts: C4 (lifecycle), C5 (log/snapshot paths) · Ownership: `packages/daemon/src/pty/**`

## Goal

Full per-session PTY management with a headless mirror (clean replay) and a log on disk — with no knowledge of WS at all (F03 consumes it via an internal API).

## Spec

- `PtyManager` (EventEmitter):
  - `spawn(spec: { sid, cwd, name?, resume?: string })` → node-pty with `AUGDECK_CMD` (default `claude`; if `resume`, passes `--resume <id>`), `TERM=xterm-256color`, cols/rows 120×32, inherited env + `AUGDECK_SESSION=sid`, `AUGDECK_PORT`, + plugin flag (`--plugin-dir <ROOT>/plugin` — the path comes from config; if F06 is not merged yet, the flag only when the dir exists).
  - `write(sid, data)`, `resize(sid, cols, rows)`, `kill(sid, signal="SIGTERM")`, `dispose(sid)`, `has(sid)`.
  - Events: `data(sid, chunk: Buffer)`, `exit(sid, code)`.
- **Headless mirror**: each session has an `@xterm/headless` (scrollback 10.000) fed with all output; `snapshot(sid)` → addon-serialize string. It is the source of the attach replay (C1) — never resend the raw log.
- **Log**: append raw bytes to `${AUGDECK_HOME}/sessions/<sid>/output.log`, rotation 50MB×2 (C5). Create dirs on demand.
- RAM backlog: nothing beyond the headless one (capped); no growing buffers of its own.
- Unexpected exit → `exit` event (F07/F12 decide the state); dispose cleans up headless + streams.

## Interfaces (exposed)

`packages/daemon/src/pty/manager.ts` exports `PtyManager` and spec types. No HTTP route here.

## Acceptance

1. Integration test (`AUGDECK_CMD="bash"`): spawn, `write("echo hi\r")`, snapshot contains `hi`; `output.log` exists and grows.
2. Resize 80×20 → `write("tput cols\r")` → snapshot contains `80`.
3. `kill` emits `exit`; dispose does not leak handles (test with a heuristic `process._getActiveHandles` or a clean vitest teardown).
4. Env `AUGDECK_SESSION` visible in the child process (`write("echo $AUGDECK_SESSION\r")`).
5. 10 simultaneous bash sessions: test process RSS stable (<150MB delta) after 1MB of output each (manual validation documented in the report).
