# F04 — UI shell: Dockview, TabStrip, leader key, palette

Phase: 1 · Depends on: F01 · Parallel with: F02, F03, F06, F08
Contracts: C1 (session/focus actions), C6 (full) · Ownership: `packages/ui/src/shell/**`, `packages/ui/src/keys/**`, `packages/ui/src/App.tsx`

## Goal

The app's shell: docks (sidebar/central/context/bottom), session TabStrip with badges, full leader key, command palette, session creation/closing/renaming. Works with data from the store (F03); before F03 is merged, develop with a local fake store following the same shared types.

## Spec

- **Dockview grid** with fixed groups (C6); toggles `leader+f/j/i` show/hide groups with persistence via `layout.save` (debounce 1s); zen mode (`leader+z`).
- **Custom TabStrip** (does not use Dockview tabs): sorts by creation; each tab shows name + state icon (C4 map — use a gray placeholder until F07 populates states); dblclick renames (`session.rename`); X closes with a confirm if `state!=="dead"` (`session.close`); + button = new session modal (cwd required with path validation via `session.create` and the daemon's error displayed; name optional).
- Tab switch: updates the central panel (TerminalHost placeholder "F05" in this phase), fires `session.focus`, keeps the MRU stack (`leader+space`).
- **Leader key engine** (`keys/leader.ts`): C6 in full — capture in document capture-phase, 1500ms window, hints overlay, `esc` cancels, overrides from `keybindings.json` (fetch via kv/daemon; default fallback). Decoupled action map (registry) — future features register actions without editing the engine.
- **Palette** (cmdk, `leader+k`/`cmd+k`): fuzzy over sessions (go to) + registered actions (new session, toggles, zen).
- Taskbar dock: reserve a fixed bottom strip (empty; F09 fills it) — height 0 when there are no chips.

## Acceptance

1. Create 3 sessions through the modal (daemon with `AUGDECK_CMD=bash`): tabs appear; `leader+1/2/3`, `leader+n/p`, `leader+space` work; `ctrl+tab` MRU when the browser allows.
2. `leader+f/j/i/z` toggle and the state survives a reload (layout.save/restore via hello).
3. Palette finds a session by fuzzy and runs "New session".
4. The leader overlay appears in <50ms and goes away on timeout/esc; the leader never leaks a key to the focused content.
5. Tests: leader engine (timeout/cancel/override) and MRU as unit; creation/switch smoke with the fake store.
