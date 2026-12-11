# TerminalHost — manual checks (F05 acceptance 1 and 3)

Items 1 and 3 need a real `claude` and a real browser, so they are not automated. Items 2, 4
and 5 are covered by `packages/ui/test/terminal/`.

## Setup

```sh
export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/v22.17.1/bin:$PATH"
./scripts/dev.sh          # augdeckd on 7777 + vite on 127.0.0.1:5173
```

Open <http://127.0.0.1:5173>, `ctrl+space t` to create a session on any repo, and wait for the
claude TUI. Keep the browser devtools console open: a `webgl unavailable` warning means the
DOM renderer took over (still correct, just slower).

## 1 — Real TUI

- 256-color output, box drawing and the spinner render without artifacts; the block cursor
  sits where claude puts it.
- Typing is fluid with no visible echo lag; `tab` completes, `up`/`down` walk the history,
  `ctrl+r` opens the reverse search, `ctrl+c` interrupts.
- `ctrl+space` never reaches claude (the leader overlay opens instead); `ctrl+space` then
  `esc` cancels and the next keystroke goes to the terminal again.
- Paste a multi-line block: it arrives as one bracketed paste, not as N submitted lines.
- `ctrl+space s` opens the find bar; type a word visible on screen, `enter` / `shift+enter`
  walk the matches, `esc` closes and returns the focus to the terminal.

## 3 — Resize and a second view

- Drag the window narrower and wider: the claude TUI reflows within a second and no row is
  clipped. `ctrl+space f` / `j` / `i` (docks) and `ctrl+space z` (zen) must reflow the same way
  without clearing the screen.
- Open a second browser tab on the same URL and select the same session: both show the same
  content (the second one replays the daemon snapshot).
- With both tabs open, resize the focused window: the geometry follows the focused view only.
  Focus the other tab and resize it: it takes the geometry over (last-focus-wins). The
  unfocused tab must not fight back — watch the WS frames in devtools: `pty.resize` leaves the
  focused view only.
