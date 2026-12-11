# ui/src

The UI is a **viewer**. Sessions and panels are the daemon's truth, arriving as C1 messages
and landing in the store (`state/`); nothing here invents or repairs that state locally.

- Ids are scoped to their connection: `sid` is not unique across machines and `streamId` only means
  something inside one connection. Key stores and selectors accordingly (F25); the same `cwd` on two
  daemons is two directories.
- The active `TerminalHost` is never remounted — a layout change moves nodes, it doesn't recreate
  them (C6). xterm survives reparenting; it does not survive a remount.
- Every dock has two representations and neither is "gone": collapsed rail ⇄ expanded panel (C6).
  A surface with no affordance is a surface the operator loses.
- Panels render **typed kinds** (C3). Extending a look means composing existing kinds, not inventing
  free-form markup — free-form is the last rung of the ladder, with a declared reason.
- Each feature owns its own directory and exports its component from there; `shell/panes.tsx` only
  wires them together and is not a place to grow feature code.
