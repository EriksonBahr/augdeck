# F36 — a grouped session lives only in the fleet

Phase: 6 · Effort: M · Depends on: F29 (groups), F30 (scope, menu), F33 (session tab menu)
Contracts: C6 4.0.0 · **No new protocol message, no daemon or storage change**
Ownership: `packages/ui/src/shell/**`, `packages/ui/src/fleet/**`, `packages/ui/src/keys/actions.ts`,
`packages/daemon/src/feedback/origin.ts` (pinned C6 version only), `e2e/**`

## Goal

- With a group open, the strip showed each member as a tab while the scoped fleet listed the same
  sessions: one list of work, drawn twice.
- Clicking a group tab only opened it; the terminal stayed on whatever was active, often a session
  of another group.
- Target: the strip holds groups and loose sessions; a grouped session is reached through its
  group tab and its fleet row.

## Scope of the work

### 1. Tab strip (`shell/**`)

| Before (C6 3.0.0) | Now (C6 4.0.0) |
|---|---|
| open group: one tab per member | no member tab, ever |
| caret, open/close, `localStorage` collapse | gone; a stored value is ignored |
| click on a group: open/close + scope | activates the group's last used session (MRU), else its first; scopes; expands a collapsed fleet outside zen; an empty group only scopes |
| group tab is never active | active while one of its sessions is; reads `group › session` |
| `1..9` over visible rows, members included | over strip tabs: each group 1, each loose session 1 |
| `n`/`p` over every session by creation | loose active: loose tabs; grouped active: the group's sessions in the fleet's order, wrapping |
| drop on the loose area leaves a group | gone; the session menu is the way out |

### 2. Fleet (`fleet/**`)

- A row click selects like a tab: same focus steps, scope = the session's group or global.
- Right click on a row opens the session menu; rename edits the row in place.
- `fleetRank`, `fleetScope`, `fleetOrder` live in `fleet/groups.ts`: the shell steps `n`/`p` in the
  order the fleet renders.

### 3. Session menu and palette (`shell/**`, `keys/actions.ts`)

- Menu on a loose tab and on every fleet row: rename · move to `<group>` (one per other group) ·
  remove from group (grouped only) · archive · close.
- Palette on the active session: "Rename session", "Move session to `<group>`", "Remove session
  from its group", "Archive session", "Close session".
- `leader r` on a grouped active session edits the session part of its group tab.

### 4. Scope rules that came with it (C6 4.0.0, Fleet scope)

- Moving the active session (menu, palette, drag) takes the fleet scope to its new group, or to
  global when it leaves one, once the daemon's `session.upsert` confirms the move.
- A group selected while empty keeps the scope until it has held a session and lost it.
- A session picked in the palette scopes like a tab ("every operator selection, whatever the
  gesture").

## Out of scope

Reordering groups; a badge per member on the group tab; member order inside the group tab;
persisted scope; anything on the wire.

## Acceptance

| # | Criterion | Proven by |
|---|---|---|
| 1 | The strip renders groups by creation, then loose sessions; a grouped session never has a tab | `tab-rows.test.ts`, `groups.test.tsx` |
| 2 | A collapse state stored before 4.0.0 is ignored; the viewer writes no group state to `localStorage` | `groups.test.tsx`, `fleet-scope.test.tsx` |
| 3 | While the active session is a member, its group tab is the active tab and reads `group › session`; boot focus names it without scoping | `groups.test.tsx`; e2e `@groups` |
| 4 | Selecting a group tab (click or `1..9`) activates its last used session, else its first, scopes the fleet, and keeps the same terminal node | `groups.test.tsx`, `fleet-scope.test.tsx`; e2e `@groups` |
| 5 | An empty group only scopes: no focus change, no `session.focus`, and the scope holds | `groups.test.tsx`, `fleet-scope.test.tsx` |
| 6 | Selecting a group expands a collapsed fleet; in zen nothing expands and the key still reaches the session | `groups.test.tsx`; e2e `@groups` |
| 7 | `1..9` counts strip tabs: each group 1, each loose session 1 | `groups.test.tsx` |
| 8 | `n`/`p`: loose active steps across loose tabs; grouped active steps across its group in the fleet's order and wraps inside it | `groups.test.tsx`, `fleet-scope.test.tsx` |
| 9 | A fleet row or palette pick scopes like a tab and takes the same focus steps (`focusedSid`, `session.focus`) | `fleet-scope.test.tsx`, `fleet.test.tsx`; e2e `@groups` |
| 10 | The session menu lists rename · move per other group · remove (grouped only) · archive · close, on a loose tab and on every fleet row; each sends `session.rename`, `session.group`, `session.archive` or `session.close`; close confirms as `leader w` does | `context-menu.test.tsx`, `history.test.tsx`; e2e `@groups` |
| 11 | Rename edits in place where the menu was opened; `leader r` on a grouped active session edits inside the group tab | `context-menu.test.tsx`; e2e `@groups` |
| 12 | Every session menu item is a palette action on the active session; its own group is never a move target | `context-menu.test.tsx`, `groups.test.tsx` |
| 13 | A loose tab dropped on a group tab sends `session.group`; the strip has no loose drop area | `groups.test.tsx` |
| 14 | Moving the active session takes the scope along once the daemon confirms it, never before | `groups.test.tsx`, `fleet-scope.test.tsx`; e2e `@groups` |
| 15 | No daemon, protocol or storage change; the daemon pins C6 4.0.0 | `feedback.test.ts` (contract headers) |
| 16 | Human check: `group › session` stays readable in a narrow strip with many groups, and the rename field sits where the session name was | no screenshot tests in v1 |

## Recorded traps

- **Empty group against F30 acceptance 6**: releasing the scope on any empty group made "an empty
  group only scopes" impossible. The scope now goes on removal, or when the group *loses* its last
  session.
- **Scope on a move is not optimistic**: set at send time, it points at a group with no member yet,
  and the release rule drops it before the upsert lands.
- **One focus path**: the fleet row carried its own copy of the strip's focus steps (the F30
  `focusedSid` bug lived there). Both call `shell/focus.ts` now.
- **Input inside a button**: a fleet row is a button; while renaming it renders as a plain row
  holding the field.
- **Group tab target**: the statistics sit outside its button so the rename field lands in place of
  the session part; the whole tab selects.
- **e2e**: a grouped session's C4 state is read on its fleet row (`App.stateMark`), which opens the
  fleet; switching to it goes through its group tab, then its row.
