# ui/src/keys

The leader engine. C6 owns the table of chords; this directory owns only how they are dispatched.

- AugDeck commands live **behind the leader**. A leader-less chord is an extra convenience and must
  never be the only path to an action — the `+`, the palette and `leader <key>` stay reachable.
- The engine listens on `document` in the **capture** phase, so the leader is consumed before the
  focused xterm can see it. While the leader window is open, every key belongs to the leader —
  bound or not.
- Chords are normalized strings (modifiers in fixed order, then one key). Compare normalized chords,
  never raw event fields.
- A bare direct key must leave editable targets alone; a chord with modifiers is consumed
  everywhere, which means it is taken away from the terminal. That trade is deliberate and gets
  written down per chord.
- **Action ids are the stable contract** between engine, palette and features. Features register
  actions; they never reach into the engine.
- Browser-reserved chords (`ctrl`/`cmd` + `t`/`n`/`w` and friends) never reach the page in a normal
  browser tab. Binding one as an extra is fine; **depending** on one is a bug. Playwright/CDP
  dispatches the key straight to the renderer and bypasses the browser accelerator, so an automated
  test proves nothing about them — that check is human.
- Overrides arrive from `keybindings.json` through `hello`. An unusable file or chord is dropped
  with a warning; the defaults always survive.
