# daemon/src

The daemon owns the processes and the truth. Clients are viewers; a PTY never changes owner.

- `seams.ts` is the orchestrator's property. A feature that needs a different shape **stops and
  reports** instead of editing it.
- `server.ts` reaches implementations through fixed factories/registrars, so a feature rewrites its
  own directory without touching shared wiring. Adding a route means adding a registrar, not a line
  in `server.ts`.
- `bus.publish` is the single choke point server→client, and `observe` is how one feature reacts to
  another's broadcast without importing it. `handle` is **fan-out**: registering never displaces an
  existing handler, and ownership decides which one answers the client — the others only watch.
- Anything read from Claude Code's transcripts is **best-effort**. That layout is unstable and is
  never a hard dependency: on any surprise, give up and let the operator answer.
- Spawned sessions must not inherit the `CLAUDE*` env markers — a process that thinks it is a nested
  session writes no transcript, and no transcript means no `--resume`.
- Anything that shells out, samples processes or kills a tree goes through `platform/` — the one
  seam that knows the OS. Outside it: no `bash -lc`, no `ps`, no signal-based tree kill, no
  assuming the executable has no extension.
- State that cannot outlive the daemon must not come back alive after a restart.
- The home is resolved once, by `pinHome` at start (C5), and read from `AUGDECK_HOME` after that.
  Nothing else decides where the home is, and nothing moves data between homes.
- A group is a folder, never a state machine: removing one loosens its sessions and kills nothing,
  and every indicator a client draws is derived from the members.
