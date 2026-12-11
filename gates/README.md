# Gates

Milestone gates: the checks that drive the **real product** — a real daemon, the real Vite app in
real Chrome, and a real `claude`. They are deliberately **not** part of `pnpm -w test`.

```
pnpm gate:m4
```

## Why they live apart from the suite

`pnpm -w test` is hermetic and fast (~16s): it fakes the browser, spawns no `claude`, and must
stay that way. But every expensive bug this project has hit lived exactly in the seams a unit
test fakes — a tool schema that serialised to `{}`, a `hello` field nobody read. A gate exists to
fail where the suite cannot.

The price is that a gate is slow, needs a GUI Chrome and a logged-in `claude`, and its result is
a **judgement plus evidence**, not a green tick. Read the JSON it prints and the screenshot it
leaves; do not automate a pass/fail on it.

## Requirements

- Google Chrome at `/Applications/Google Chrome.app` (`playwright-core` drives it; no browser
  download).
- `claude` on `PATH`, authenticated.
- `pnpm -w build` run first — a gate loads `packages/daemon/dist`.

`GATE_SHOTS=/some/dir` chooses where screenshots land (default `/tmp`). Each gate uses its own
`~/.augdeck-<gate>` home and wipes it on start, so a run never inherits state.

## Writing one

`harness.mjs` has the rig: `startDaemon`, `startUi`, `openApp`, and page helpers that encode
lessons already paid for — 3D is disabled because a WebGL terminal cannot be read back, panel
tabs are clicked by title because the span's centre lands on the close button, and a collapsed
dock mounts nothing so panel assertions expand it first.

Assert on identity and state, not on terminal text: a TUI reflows on resize, so comparing its
text across a layout change compares reflow, not survival.
