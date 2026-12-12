# F29 — session groups in the tab strip

Phase: 5 · Effort: M/L · Depends on: F04 (shell/TabStrip/modal), F07 (session store), F12 (persistence)
Contracts: C1 2.4.0, C4 2.2.0, C5 2.2.0, C6 2.1.0 · Ownership: `packages/daemon/src/groups/**`,
`packages/daemon/src/db/**`, `packages/daemon/src/persist/**`, `packages/ui/src/shell/**`,
`packages/ui/src/state/**`, `packages/shared/fixtures/**`
Numbering/phase: the orchestrator's decision.

## Goal

The tab strip is a flat list: 9 sessions become 9 tabs and the operator loses sight of which work is
which. The request is that a tab can be a **folder**: "release" with only the release's sessions inside,
closed by default, showing at a glance how many there are and whether any wants attention.

The fleet already groups by `cwd` (`ui/src/fleet/groups.ts`) and **stays as it is**: `cwd` is derived and
answers "which repository?". A group is intent and answers "which work?" — a release's sessions
live in different repos, and two sessions in the same repo can be pieces of work that do not talk to each other.

## Why a group is an entity, not a label

The operator asked for **0..n**. An empty group does not survive a name derived from a member: moving the last
session out would delete the folder under their cursor, and creating the folder before the sessions would be
impossible. That is why `Group = { gid, name, createdAt }` in C4, with `gid` as identity and `name`
as a unique display (trim, case-insensitive) — it is the unique name that makes "typing a new name"
unambiguous in the dropdown.

And that is why a group is the **daemon's** truth, not the viewer's: a grouping that only exists in the browser
dies on F5 and makes two viewers disagree about the same fleet.

## Scope

### 1. Daemon (`groups/**`, `db/**`, `persist/**`)

`attachGroups(ctx)` already exists as an empty seam in `groups/index.ts`, wired in `server.ts` — it is the one
the agent fills in. It needs to:

- install `bus.snapshotProvider('groups', …)` (`hello` already reads that key);
- register the C1 handlers `group.create` / `group.rename` / `group.remove` / `session.group`;
- publish `group.upsert` / `group.removed`, and one `session.upsert` per affected session.

`group.create` is **idempotent by normalized name**: an existing name returns the existing group.
`group.remove` loosens the sessions, never kills them (C4 rule 3).

`session.create` gains `gid` / `groupName` and resolves the group **before** creating the session, so the
session is born inside it — with no round trip the UI would have to sequence.

Persistence: migration `004_session-groups.sql` (`groups` table, unique index on `lower(name)`,
`sessions.gid`), round-trip of `gid` on rehydration, and groups loaded at boot **before**
any client connects.

### 2. UI — store (`state/**`)

`groups` enters the store from `hello` and from `group.*`. A `gid` that does not match any
known group = loose session (C4 rule 2) — the viewer never invents a group.

### 3. UI — TabStrip (`shell/**`)

Everything C6 2.1.0 describes: group tab collapsed by default with short statistics, in-place
expansion, `1..9` counting visible tabs, collapse in `localStorage`, drag & drop in and
out. A group never becomes focus — `activeSid` is always a session.

> Superseded by F36 / C6 4.0.0: no member tabs, no expansion or collapse state, no drag out;
> `1..9` counts group and loose tabs; a group tab activates its last used session. `activeSid`
> is still always a session.

### 4. UI — new session modal

A second combobox, next to the `cwd` one F27 already delivered: lists the existing groups and accepts
a typed new name. Picking from the list sends `gid`; typing sends `groupName`. Empty = loose session,
which is today's behavior and remains the default.

## Out of scope (v1)

Reordering groups by drag; group inside a group; dragging a whole group; color per group; group
action (park/close all). None of this was asked for, and each of them is a UX decision of its own.

## Acceptance

1. Create a group from the modal with a new name: the session is born inside, and the group tab appears.
2. A group with 0 sessions **survives** moving the last one out, and a daemon restart.
3. Statistics match the members: total, `needs_you` (hidden when 0), working dot, unread
   dot — derived on every render, never accumulated.
4. Collapsing/expanding does not unmount the active session's `TerminalHost` (C6) and does not change `activeSid`.
   *F36: no collapse any more; selecting a group changes `activeSid` and keeps the terminal node.*
5. `1..9` reaches exactly what is visible: with a closed group in the middle, the number of the next
   session does not skip. *F36: each group and each loose session is one number.*
6. Dragging a loose tab onto the group moves it (`session.group`); dragging to the loose area takes it out. Both
   survive F5 and show up in the other open viewer. *F36: dragging out is gone; the session menu
   moves a session out.*
7. `group.remove` leaves the sessions alive and loose — no process dies.
8. A duplicate name (different case/spacing) does not create a second group: `group.create` returns the same one.
9. Migration 004 applies over an existing database without losing a session.
10. Unit: name normalization and idempotency, orphan becomes loose, numbering of visible tabs,
    derived statistics, schemas/golden of the new messages.
11. Live verification (not automatable in jsdom, and the agent **reports** instead of claiming): two
    viewers open on the same daemon, move a session in one and see it in the other.

## Recorded traps

- **Numbering**: `1..9` today is an index into the sessions array. It becomes an index into the **rendered** list;
  reusing the old index makes the key open a hidden session.
- **`hello.groups` is defaulted, not required** (`z.array(groupSchema).default([])`): a daemon earlier
  than C1 2.4.0 does not send the field, and a viewer that refused the `hello` would lose the whole fleet because
  of a list of folders.
- **Dragging inside a tab strip with xterm next to it**: the `app` panel gate already showed xterm's canvas
  intercepting the pointer. If a browser test needs to click/drag, `evaluate(n => n.click())`
  bypasses the actionability check — but measuring via CDP measures Playwright, not the product (see the
  `eval` trap in STATUS).
