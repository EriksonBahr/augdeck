# F30 — fleet scope by group + context menu

Phase: 5 · Effort: M · Depends on: F29 (groups), F07 (fleet), F04 (shell/palette)
Contracts: C6 2.2.0 · **No new protocol message**
Ownership: `packages/ui/src/fleet/**`, `packages/ui/src/shell/**`, `packages/ui/src/keys/**`
Numbering/phase: the orchestrator's decision.

## Goal

F29 delivered half the promise: the folder exists in the strip and the fleet stayed global. Grouping without
scoping focuses nothing — the operator opens "release" and keeps looking at the whole fleet.

Two things, both reported by the operator:

1. **Scope**: a selected group tab filters the fleet to that group; a loose session tab brings back
   the global fleet.
2. **Context menu**: remove group, and create group.

## Finding that frames item 2

`group.rename` and `group.remove` have been in C1 since 2.4.0 and **no UI surface calls them**
(`grep` in `packages/ui/src`: only `session.group` has an emitter). Written and unreachable protocol. The
menu is not decoration — it is the missing door.

`group.create` has no direct path either: today a group is only born as a side effect of
`session.create { groupName }`. "New group" in the menu is the first time creating an empty folder is
possible through the UI, and it is what gives meaning to the `0..n` C4 already guarantees.

## Scope of the work

### 1. Fleet scope (`fleet/**`, `shell/**`)

`scopeGid: string | null` in the shell store, **not persisted** (neither `localStorage` nor layout).
Full rules in C6 2.2.0 — summary of what changes in the code:

- `TabStrip`: click on a group tab toggles collapse **and** sets the scope; click on a session tab
  sets the scope to its group (or `null`). *F36 / C6 4.0.0: a group tab no longer collapses; it
  activates its last used session and scopes. A fleet row click scopes too.*
- `FleetSidebar`: filters the list and the counters by the scope, and shows a header with the
  group name and a control to go back to global.
- Group removed or emptied → scope goes back to `null`. *F36: a group selected while empty keeps
  the scope until it has held a session and lost it.*

The grouping by `cwd` inside the fleet (`fleet/groups.ts`) **stays**: it organizes what is
listed, and the scope decides what goes into the list. They are different questions.

### 2. Context menu (`shell/**`)

A new component, the product's first. Targets and items in C6 2.2.0. What the contract does not repeat:

- Render in a portal, with the position pinned to the pointer and corrected so it does not leave the window.
- `role="menu"` / `role="menuitem"`, focus on the first item when opening, focus back on the target when
  closing. Without that, it is a `<div>` only the mouse can see.
- Removing a group with members goes through the confirmation dialog, in the same single slot as the others
  (`shellStore.dialog`) — C6 already forbids stacking dialogs.
- "New group" and "New session in this group" reuse F29's modal and `GroupField` instead of
  inventing a second creation path.

### 3. Palette (`keys/**`)

Each menu action goes into the command palette with the group in the title ("Remove group release"), because
C6 forbids mouse-only surfaces. It is also the test path without simulating a right click.

## Out of scope

Menu on a session tab; reordering groups; moving a session through the menu; color per group; persisted scope;
multiple scope (two groups at the same time). *The session menu came with F33 (archive) and F36
(rename, move, remove from group, close, on tabs and fleet rows).*

## Acceptance

1. Selecting a group tab filters the fleet to that group; the counters match the visible list.
2. Selecting a loose session tab brings back the global fleet.
3. Selecting a session tab **inside** a group scopes to that group.
4. An active scope announces itself with the group name and has a working control to go back to global.
5. F5 comes back with the global fleet, never filtered.
6. Removing the scoped group (or taking its last session out) returns the scope to global without
   leaving an unexplained empty list.
7. Right click on a group tab opens a menu with rename · new session here · remove.
8. Right click on the strip background opens a menu with "New group"; creating an empty group works and the
   tab appears with `0`.
9. Removing a group **with** members confirms, saying how many sessions become loose; once confirmed, the
   sessions stay alive and loose (C4 rule 3) and no process dies.
10. Removing an **empty** group does not ask for confirmation.
11. Menu: `esc` closes, arrows navigate, `enter` picks, clicking outside closes, acting closes. Focus goes back
    to the target. The menu is not clipped by the strip.
12. All menu actions reachable from the palette, and that is how the keyboard tests
    exercise them.
13. Live verification in real Chrome (the agent **reports** what it did, does not claim): scope changing when
    switching tabs, menu opening on right click, and removal of a group with members.

## Recorded traps

- **Fleet counters**: `fleetCounts` today counts the whole `sessions`. Scoping the list and forgetting
  the counters produces "0 sessions" under "3 needs you".
- **Scope is not focus**: scoping cannot touch `activeSid` nor send `session.focus`. The fleet
  still navigates (`select`), and navigating still does the three steps `useShellController`
  does — the `focusedSid` bug that emptied the context dock has already happened here.
  *F36: selecting a group now activates its last used session (an empty group only scopes), and
  the fleet and the strip share `shell/focus.ts`.*
- **Menu inside a container with overflow**: the strip scrolls; a menu in normal flow gets cut off. Portal.
- **Measuring via CDP measures Playwright**: `page.click({button:'right'})` is real input, but
  `evaluate(n => n.dispatchEvent(new MouseEvent('contextmenu')))` does not prove the browser would open it
  — and Chrome's native menu has to be suppressed with `preventDefault`, which is precisely what
  we want to prove.
