# C6 — Keybindings and Layout

Version: 5.5.0 · Consumers: F04, F05, F29, F30, F33, F35, F36, F37, F38, F39, F40, F41, F44, F45, F46, F47 · Edited only by the orchestrator.

## Leader key (all augdeck commands live behind it)

- Leader = **`ctrl+space`**. 1500ms window for the next key; `esc` cancels; a discreet overlay shows the options while open.
- Captured on `keydown` in the document's capture phase; when focus is in xterm, the handler runs BEFORE the terminal and consumes the event (the terminal never sees the leader).
- Overrides config: `${AUGDECK_HOME}/keybindings.json` (`{ "leader": "ctrl+space", "bindings": { "<action>": "<key>" } }`) — loaded at UI boot via the daemon (`kv`).

## Action table (v1)

| Key after leader | Action |
|---|---|
| `1`..`9` | go to tab N; a group tab goes to that group's last used session |
| `n` / `p` | next / previous: across the loose session tabs, or, with the active session in a group, across that group's sessions in the fleet's order |
| `space` | toggle with the last used tab (MRU) |
| `t` | new session (modal: cwd + name) |
| `w` | close tab (confirm if the process is active) |
| `r` | rename tab |
| `f` | toggle sidebar (fleet) |
| `i` | toggle contextual panel |
| `k` | command palette (cmdk: fuzzy over sessions + actions; also `cmd+k` directly) |
| `z` | zen mode (terminal only; repeat to go back) |
| `s` | search the active terminal's scrollback |
| `g` | diff of the active session's folder: asks the daemon (C1 `git.diff`, uncommitted), expands the context dock and shows the `Diff` panel; repeat to refresh |
| `e` | expand the context dock's active panel over the window; repeat to go back |

Direct extras (no leader, when the browser allows): `ctrl+tab`/`ctrl+shift+tab` = MRU next/prev. Never depend on `cmd+1..9`/`cmd+w` in a browser.

## Tab strip with groups (F29, F36)

The strip holds two types of tab, groups first by creation, then the loose sessions:
**group**, which contains 0..n sessions (C4), and **loose session**.

- **A grouped session has no tab.** It is listed in the fleet and nowhere else; the strip never
  shows the same session the fleet shows under a group. A group tab does not open or close.
- **Group statistics, in this order and only these**: total sessions; how many in `needs_you`
  (hidden when 0); a "someone working" dot if there is `working`/`starting`; an unread
  dot if any member has it. All derived from the members on every render (C4 rule 5) — a group
  does not keep its own state, and a counter that remembers is a counter that lies.
- **The group tab names what is on the terminal.** While the active session is a member, its group
  tab is the active tab and reads `group › session`. `activeSid` is still always a session.
  `leader r` on a grouped session edits its name there, in place of the session part.
- **Selecting a group tab** (click or `1..9`) activates that group's last used session, or its
  first when none was used yet, and sets the fleet scope to the group. An empty group only scopes
  (and still expands a collapsed fleet).
- **`1..9` counts the tabs in the strip**: each group is 1, each loose session is 1.
- **`n` / `p`** step across the loose session tabs while the active session is loose. With the
  active session in a group they step across that group's sessions, in the order the fleet lists
  them, and wrap inside the group.
- **Drag & drop**: dragging a loose session tab onto a group tab sends `session.group` with that
  `gid`. The way out of a group is the session menu (below): a grouped session has no tab to drag.
  Reordering groups stays post-v1.
- Collapse state a viewer stored before 4.0.0 (`localStorage`) is ignored.

## Fleet scope (F30, 2.2.0)

The fleet now has a **scope**, a `gid` or nothing, which is viewer state and is **not** persisted.

- Selecting a **group** tab: scope = that group, and its last used session becomes active (4.0.0).
  With the fleet collapsed it also expands the fleet: a grouped session has no other clickable
  place. In zen mode nothing expands; the keyboard still reaches every session.
- Selecting a **session**, by its tab or its fleet row: scope = its group, or nothing if it is
  loose. That is, a loose session brings back the global fleet.
- **Applies to every operator selection, whatever the gesture**: click, `1..9`, `n`/`p`,
  `space`, `ctrl+tab` and the newly created session. The gesture does not change the meaning — if `n` did not
  escape, the fleet would show one group while the terminal shows another.
- **Automatic focus does not scope**: falling back to the MRU when the active session disappears, and the initial focus at
  boot. It is not a gesture, and a fleet that narrows by itself reads as a vanished session.
- Scoped, the fleet lists **only** that group's sessions, and the counters row counts what
  is in the list. A counter that disagrees with the list below it is worse than no counter; the
  global awareness lives in the group tabs' statistics, which remain visible.
- **Scope has to announce itself and have a way out**: the fleet shows the group name and a control that
  goes back to global. It is the same rule as the dock (2.1.0) — a filtered surface with no affordance is a
  surface the operator thinks they lost, and in this fleet "my sessions disappeared" has already
  happened for another reason.
- **It does not persist** (neither `localStorage` nor layout): coming back from an F5 with the fleet filtered is
  exactly that scare: what the scope hides leaves no trace.
- A removed group, or one that loses its last session, returns the scope to global. A group
  selected while empty keeps the scope until then (4.0.0).
- Moving the active session to another group, or out of its group, takes the scope along once
  the daemon confirms the move (4.0.0).

## Context menu (F30, 2.2.0)

The product's first. It only exists because of two C1 actions that today **no surface
calls** (`group.rename`, `group.remove`) — it is not decoration, it is the missing path.

- **Group tab**: rename · new session in this group · remove group.
- **Strip background / `+` button**: new group.
- Removing a group with members **confirms**, saying how many sessions will become loose. No
  process dies (C4 rule 3), but regrouping is manual work for the operator. An empty group is removed
  directly.
- **The mouse cannot be the only path**: every menu action also exists in the command palette
  (`leader k`), which is where C6 already puts actions without their own key. A menu that only opens with a right click
  is a surface a keyboard operator cannot reach.
- Menu semantics, no invention: `esc` closes, arrows navigate, `enter` picks, clicking outside
  closes, and the menu closes on acting. Rendered outside the strip's flow — the strip has overflow, and
  a clipped menu is a broken menu.
- **Session** (4.0.0, F36): the same menu on a loose session's tab and on every fleet row, in this
  order: rename · move to `<group>` (one item per other group) · remove from group (grouped
  sessions only) · archive · close. The fleet row is the only surface a grouped session has, so
  everything its tab used to offer lives here. Rename edits the name in place where the menu was
  opened; close confirms as `leader w` does.
- From the palette the same actions act on the active session: "Rename session", "Move session
  to `<group>`", "Remove session from its group", "Archive session", "Close session".

## History (F33, 2.3.0)

- Palette: each session shows its last activity (`3h`, `12d` — C4 2.3.0) and, without a search, comes
  sorted by the most recent. With a search, the **archived** ones go into a group of their own, marked
  `archived · 12d`; picking one restores and focuses it. Without a search they stay out, so as not to push the
  actions down.
- "History…" (palette, no key of its own) opens the list of archived ones: name, cwd, group, last
  activity and archive date, searchable, most recent first. `enter` restores and focuses.
- The same "last activity" formatting appears in the tooltip of the tab and of the group tab and in the
  fleet row. The tooltip is written on hover, not on render.
- Restoring is not optimistic: the tab appears on the daemon's `session.upsert`, and focus goes to it
  when it arrives.

## Layout

- Engine: Dockview. Fixed groups: `sidebar` (left), `central` (TerminalHost), `context` (right). **Session tabs are a TabStrip of their own** (not Dockview tabs) — full control of badges/states; session popout stays post-v1.
- **Every dock has exactly two representations and never disappears**: *collapsed* = thin rail on the
  edge (the dock's icon + optional badge; its name is the tooltip and the accessible name),
  *expanded* = Dockview panel. The rail itself is the control
  that toggles between the two, and stays visible when expanded — it only disappears in zen mode. A dock
  hidden without a rail is forbidden: the operator cannot lose sight of the surface.
- **The terminal is the default.** The initial state (`DEFAULT_UI_FLAGS`) has all three docks collapsed:
  `central` takes the whole screen and the operator opens what they need. Each boolean flag of
  `ui.{sidebar,context}` means **expanded**, not "visible".
- **A collapsed rail carries a badge derived from structured content.** A `progress` panel
  (C3 1.2.0) running in that dock becomes `current/total` (or just `current`, if indeterminate)
  on the rail — it is the concrete payoff of typing progress instead of drawing it: prose cannot be
  summarized. A finished or failed panel produces no badge.
- Closing a Dockview panel is disabled: collapsing is via the rail or the leader (`f`/`i`).
- **The context dock follows the active session's panels** (5.2.0). It is expanded while the active
  session has a panel placed in it and collapsed while it has none. The rule is applied when the
  active session changes and when that session's panels change.
  - The operator's own toggle (rail or `leader i`) wins for that session: a dock they collapsed
    stays collapsed and a dock they expanded stays expanded, with or without panels.
  - A panel that was not there (a new `panel_id`) ends that choice and the rule applies again: a
    dock the operator collapsed shows the new panel. An update to a panel already there does not
    reopen it: a `progress` panel updates every few seconds.
  - The choice is per session, viewer state, never persisted. The saved `ui.context` is what the
    dock was; on load the rule decides again.
  - In zen nothing expands; leaving zen applies the rule. An expanded panel (F38) is unaffected.
- **A collapsed rail counts what is behind it** (5.2.0), above the progress badge:
  - context: the number of panels the active session has in that dock; nothing at 0.
  - fleet: the number of sessions in `needs_you`, in the attention colour; nothing at 0.
  - An expanded dock's rail shows no count. The fleet does not expand on a state change: it
    expands only as the fleet scope rules say (4.0.0).
- **A dock draws its own header** (5.1.0). Dockview's tab row is not shown for any group; the
  terminal has no header.
- **Status bar** (5.1.0): one line at the bottom of the window, present except in zen: connection,
  session count, daemon version, the last error, pending feedback reports (2.4.0) and the leader
  key. It takes its own height and covers nothing.
- **Empty window** (5.1.0): with no session, the terminal's place shows how to open one: the action
  and its key, the leader key, the palette. The TerminalHost stays mounted under it.
  - With Claude Code sessions open outside AugDeck (5.5.0, F47) it splits in two: on the left those
    sessions, each with a checkbox, and one action that imports the checked ones; on the right
    what it shows without them. A session in the middle of a turn starts unchecked.
  - Sessions of one folder are listed under it, with a checkbox for the folder and one for all. Two or
    more checked in a folder are imported into a group named after it (F29); one alone stays loose.
  - Imported sessions are asleep (C4 3.2.0) and the first takes the focus, which starts it. With a
    group among them a collapsed fleet expands: that is where its sessions are listed.
  - The line between the halves is a sash: drag, arrow keys, double click to centre. Its place is
    not stored. In a narrow pane the halves stack and the sash goes.
- **In the desktop app on macOS the tab strip is the window's title bar** (5.1.0): it drags the
  window, its controls do not. In zen a bare bar of the title bar's height stays.
- Persistence: on every change (debounce 1s) → `layout.save { id: "workspace", json }` (C1). `json = { dockview: <serialized>, ui: { sidebar: bool, context: bool, zen: bool } }`.
- A layout change (a dock expanded or collapsed, zen on or off) NEVER unmounts the active tab's TerminalHost (move nodes, do not recreate — xterm survives reparenting; re-fit after the change).

## Expanded panel (F38, 4.1.0)

- Any panel of the context dock, of any kind, can be opened over the whole window: an
  **Expand** control in the dock's panel header, `leader e`, and "Expand panel" in the palette.
- Expanded, the panel covers the window under a bar with its title and **Close**. `esc`,
  **Close** and `leader e` go back. One panel at a time.
- Nothing is recreated on the way in or out: the terminal is not unmounted, and an `html` or
  `app` panel keeps its frame (no reload, no lost state).
- `esc` pressed inside an `app` panel's frame reaches the window and closes it. Inside an `html`
  frame, which runs no script, it does not: **Close** is always there.
- Viewer state, never persisted. It ends when the panel is removed or another session becomes
  active.
- A panel may lay itself out differently while expanded (the diff does, below).

## Diff panel (F37, 4.1.0)

- A `diff` panel opens as a summary: one collapsed row per file with its status, `+`/`−`
  counts and a **viewed** box; generated files are gathered under one row at the end and stay
  out of the totals. Nothing of a file is rendered until the operator opens it.
- An omitted file says why (generated, binary, too large). A generated one offers
  **Show anyway**, which asks the daemon again with that path in `full`.
- **Viewed** is viewer state: it collapses the file, feeds `N of M viewed`, and is dropped when
  that file's diff changes.
- A panel whose content has `source.kind: "git"` also shows the scope (**Uncommitted** /
  **Branch**) and a refresh control with its age; both send `git.diff`. A diff the agent sent
  shows neither.
- "Diff: uncommitted changes" and "Diff: branch changes" in the palette do what `leader g` does
  for each scope. A refused request (`not_a_repo`, `no_base`, `git_failed`) is said in the
  dock and changes no panel.
- Expanded and at least 900 px wide: the file list sits in a left column and the chosen file on
  the right, side by side. Narrower, and in the dock, it is unified.

## Review comments on a diff (F39, 4.2.0)

- Any `diff` panel, the git one included. State and delivery are C1 "Review".
- An agent comment sits under its line when the file is open: `Claude`, its severity, the body,
  and **Dismiss** (then **Restore**). A dismissed one stays, dimmed, and is not sent.
- The operator clicks a line's number to open a box under it; **Comment** saves a draft tagged
  `pending`, **Cancel** drops the box. A draft has **Delete**.
- A file's row shows how many comments it carries that are not dismissed. Comments never open a
  file by themselves.
- A bar at the bottom of the panel, shown while the panel has any comment: `N yours, M from
  Claude` and **Send K to session**, K being what `review.send` would send. With K at zero it is
  disabled. A refusal is said beside the button and nothing changes.
- What was sent is tagged `sent`, loses its buttons and stays where it is.
- A comment whose line is not in the diff is listed at the end of its file; one whose file is
  not in the diff, under "Not in this diff" at the end of the list. Both are still sent.
- Side by side, a comment spans both columns under its line.

## Diagram zoom (F40, 4.2.0)

- A `mermaid` panel opens fitted to the panel's width, as before, with a small toolbar: `−`, the
  percentage of the diagram's natural size, `+`, and **Fit**.
- `ctrl`/`cmd` + wheel and a pinch zoom at the pointer; a drag pans, and so does scrolling; a
  double click goes back to fit. A plain wheel only scrolls.
- Range 10% to 400%. Zooming scales the drawing itself: text stays sharp.
- Viewer state per panel, never persisted. Fitted, it stays fitted when the panel's width
  changes or the panel is expanded (F38); zoomed, it keeps its percentage. A new diagram source
  goes back to fit.

## Panel zoom (F41, 4.3.0)

- Every panel but `mermaid` (F40) and `canvas` (F46), which have their own zoom, gets `−`, the percentage and `+` in its
  header, in the dock and expanded. A click on the percentage goes back to 100%.
- Steps: 50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300.
- It scales what the panel shows, text included, an `html` or `app` panel's frame too. The header
  and the rest of the window do not change, and nothing is recreated: a frame does not reload.
- Viewer state per panel, never persisted, kept between the dock and expanded.
- No key: `cmd`/`ctrl` with `+` and `−` stays the window's own zoom.

## Feedback reports (F35, 2.4.0)

- While at least one report is pending, the status line shows `N report(s) to file` as a button.
  With none it shows nothing.
- "Feedback reports…" (palette, no key of its own) and that button open the list: kind, summary,
  age, newest first. Per report: **Review on GitHub** opens the prefilled issue in the system
  browser, **Search existing** opens the issue search for its id, **Dismiss** drops it.
- Not optimistic: a row leaves on the daemon's `feedback.removed`.
- A report the operator asked the session for (C1 `feedback.open`) opens its prefilled issue in
  the system browser with no click, in the window that has the focus, and leaves the list as
  one opened with **Review on GitHub** does.

## Changelog

- 5.5.0 — the empty window offers the sessions open outside AugDeck beside **New session** (F47).
  No key and no action changes.

- 5.4.0 — a `canvas` panel (F46) has no panel zoom control: its canvas zooms by itself, and the
  two together scaled it twice. No key and no action changes.

- 5.3.0 — a report the operator asked for opens its prefilled issue at once (C1 3.3.0,
  C3 4.3.0). No key and no action.

- 5.2.0 — docks follow their content (F45). The context dock expands for a session that has
  panels and collapses for one that has none; the operator's toggle wins per session until a new
  panel arrives. A collapsed rail shows a count: panels on the context rail, sessions that need
  the operator on the fleet rail. No key, no action and no message changes; `ui.context` keeps its
  place in the saved layout and is no longer what decides on load.

- 5.1.0 — the window's chrome (F44). A rail shows an icon, its name moves to the tooltip; docks
  draw their own headers and Dockview's tab row goes; the status line gets a bar of its own
  instead of floating over the corner; an empty window says how to open a session; on macOS the
  tab strip is the title bar. No key, no action and no message changes.

- 5.0.0 — **decision taskbar removed (F09).** The bottom strip, its permission, elicitation
  and stalled-tool chips, `leader d` and the "Focus decisions" action leave. With permission
  prompts skipped by default the strip was almost never shown, and a chip could only jump to
  the session. `d` is free; a key that `keybindings.json` gives to `focus.decisions` does nothing.
  `needs_you` stays on the tab, the fleet and the notification (C4).

- 4.3.0 — zoom for every panel (F41): the header's `−`, percentage and `+`.

- 4.2.0 — review comments on a diff panel (F39) and zoom and pan for diagrams (F40).

- 4.1.0 — the expanded panel (F38) and the diff panel (F37). `leader e` and `leader g`, their
  palette actions, the summary-first diff with viewed marks, and the git scopes. No dock is
  added: the diff is a panel of the context dock, asked for and never watching.

- 4.0.0 — **a grouped session lives only in the fleet (F36).** With a group open the strip showed
  each member as a tab while the scoped fleet listed the same sessions, and clicking a group left
  the terminal on another group's session. Removed: member tabs, group open/close and its
  `localStorage` state, the "closed group still shows the active tab" exception, dropping a tab
  on the loose area to leave a group. Changed: a group tab activates its last used session and
  reads `group › session` while one of its sessions is active; `1..9` counts group and loose
  tabs; `n`/`p` stay inside the active session's group; selecting a group expands a collapsed
  fleet. Added: the session menu on fleet rows and loose tabs (rename, move, remove from group,
  archive, close) and its palette actions. No new message on the wire.

- 3.0.0 — **pre-publication cut.** The `runners` group leaves with the runners (F20) — its rail
  badge, its tab strip and the spinner · ✓ · ✗ glyph. Reason: a panel button ran a shell command
  outside Claude Code's permission system, which the security review flagged, and the product
  does not need that surface. 2.0.0 had already taken away its dock; this closes the consequence
  it declared, by removal rather than by a new surface. Named layouts leave too (F18): `leader+l`
  and its picker, "save current as…", the undo toast a suggested layout left, and the read-only
  built-ins `default`, `review`, `fleet` and `zen` (zen mode, `leader+z`, stays). Reason: saving
  and applying layouts by name is surface the product does not need. **What stays**: the window's
  own arrangement — docks, rails and zen, saved as `workspace` on every change and restored at
  boot — and the rule that a layout change never remounts the terminal. `l` is free; a
  `keybindings.json` that still binds `layout.picker` binds a key to nothing.

- 2.4.0 — feedback reports in the status line and in the palette (F35). No new key.

- 2.3.0 — session tab menu (only "Archive") and the history in the palette (F33). 2.2.0 refused the
  session tab menu until someone asked; the operator asked to archive from there. No new key:
  both actions live in the palette, like the group ones.

- 2.2.0 — fleet scope and context menu (F30). Grouping without scoping delivered half the
  promise: the folder existed in the strip and the fleet stayed global, so the group did not *focus*
  anything. And `group.rename`/`group.remove` had been in C1 since 2.4.0 without any surface that
  called them — written and unreachable protocol. **No new message**: this version only gives a door
  to what already exists on the wire.

- 2.1.0 — tab strip with groups (F29): collapsible group tab with derived statistics, `1..9`
  counting visible tabs and drag & drop in and out. The fleet's grouping by `cwd`
  stays as it is — it is derived and answers another question ("which repo?"), not "which work?".

- 2.0.0 — **`bottom` dock removed**, and with it git, resources and runners as surfaces of their own.
  It was information the operator did not read: git they see in the terminal, resources only matter when
  something is heavy, and the runner only when they fired it themselves. `leader+j` goes away; `placement:"bottom"`
  ceases to exist (C1/C3 2.x). **Declared consequence**: a `target:"shell"` action (F20)
  now runs with no surface to show output on — either it gets one, or it becomes blind execution.

- 1.4.0 — collapsed rail gains a badge derived from a `progress` panel.

- 1.3.0 — `leader+m` opens the resources panel. F16 asked for `leader+r`, which is already rename tab
  in this same table; `m` (metrics/memory) was free and is mnemonic.

- 1.2.0 — `runners` group in the bottom dock, with a rail badge and a tab strip of its own
  (F20, phase 4). Origin: proposal P01.
- 1.1.0 — docks now have two mandatory representations (collapsed rail ⇄ expanded
  panel) and the initial state becomes a full-screen terminal with everything collapsed. Before, the
  `default` opened all three docks and squeezed the terminal, and collapsing amounted to disappearing.
- 1.0.0 — initial.
