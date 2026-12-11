# Taskbar — manual checks (F09 acceptance 1)

Acceptance 1 needs two real `claude` sessions and a browser, so it is not automated.
The rest is covered by `packages/ui/test/taskbar/`.

## Setup

```sh
export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/v22.17.1/bin:$PATH"
./scripts/dev.sh          # augdeckd on 7777 + vite on 127.0.0.1:5173
```

Open <http://127.0.0.1:5173> and create two sessions on different repos (`ctrl+space t`
twice). In each one, ask claude to run something that needs approval, e.g. a `Bash` command
the harness has no permission rule for.

## 1 — Two sessions, two chips

- Both chips coexist in the strip; each shows the name of its session and a different
  color on the left edge and on the session label. The counter on the right corner reads 2.
- The oldest chip sits leftmost; the strip only reserves height while chips exist (clear
  everything and the terminal grows back edge-to-edge, no overlap).
- Click "go to session" (`↗`) on the **second** chip: the active tab switches to it and the
  first chip stays put.
- `ctrl+space d`, then `←`/`→` to walk, `enter` to jump to the chip's session. `esc` returns
  the focus to the terminal you came from.

## Mirror chips

Sessions blocked on their own TUI (`needsYou` with `permission`/`elicitation`,
produced by F07) show a chip with no answer buttons, only "go to session" (`↗`, or `enter`),
which switches the tab. Answering happens in the TUI: the chip disappears on its own once
the session leaves `needs_you`.

## Watchdog chip

A tool still in flight after 10 minutes gets its own chip (`<tool> for Nmin`) with a "view"
button that jumps to the session. It does not change `state`: the session is working, just
taking too long.
