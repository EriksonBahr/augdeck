# ui/src/shell

Tabs, docks, dialogs and the wiring between the leader engine and the daemon. The sessions it shows
belong to the daemon.

- Everything outside comes through `ShellServices` (`useSessions` / `send`), swapped wholesale in
  tests. Shell components don't import the store or the ws client directly.
- **A tab exists when the daemon says so.** Creation sets local dialog state only; the tab appears on
  the daemon's upsert, never optimistically.
- Client-side `cwd` validation is **shape only** — existence is the daemon's answer, delivered as a
  C1 `error`.
- Dialogs are single-slot: asking for one that is already open must not stack it, reset it, or throw
  away what the operator already typed.
- A session that vanishes loses focus and its MRU slot; focus falls back through the MRU, then to the
  first tab.
- A group tab is never a focus target: `activeSid` is always a session, and `1..9` indexes the
  rendered rows (`tabRows.ts`), not the session array. Group collapse is viewer state in
  `localStorage`, never on the wire.
- The fleet scope is set by pointing at a tab and by nothing else — never by a fallback focus, or an
  F5 comes back filtered. It is never persisted, and a group that is gone or empty releases it.
- The context menu renders in a portal, focuses its first item and hands the focus back. Every item
  it offers is also a palette action; a right click is never the only way to an action.
- Layout persistence saves on debounce and restores **flags only**. Replaying a serialized dockview
  would remount the terminal, which C6 forbids.
