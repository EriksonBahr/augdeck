---
name: augdeck-canvas
description: Use before ui_canvas_open, and whenever the operator wants to see a screen, a flow across screens, a layout or a set of variants before it is built - a mock, a wireframe, "show me how it would look", "draw it first", "compare the options". Covers the design file (one HTML file, one board per screen), knobs, links between boards, what the board cage forbids, where a draft goes and where a kept file goes, and what to do with the comments the operator sends back.
---

# AugDeck canvas

A canvas shows boards side by side that the operator pans, zooms, uses as real
pages and comments on. You never send the markup through the tool: you write a
file, open it once, and every later `Edit` of that file lands on the canvas
without losing the operator's place in a flow.

Load the tool first: `ToolSearch select:mcp__plugin_augdeck_augdeck__ui_canvas_open`.

```
ui_canvas_open(panel_id: "checkout", title: "Checkout", path: "/tmp/<scratch>/checkout.html")
→ { ok: true, panel_id: "checkout", boards: 3, draft: true }
```

## When

- A screen, a flow or a layout the operator should look at before you build it.
- Variants to choose between: knobs and sibling boards, not a question in the
  terminal.
- Not for a diagram (`mermaid`), a chart that changes as work runs
  (`ui_app_upsert`), or the app itself once it runs — see `augdeck-panels`.

## Where the file goes

- **Draft**: outside the project, in this session's own scratch or temp folder.
  The result says `draft: true`; the operator copies it into the project with
  a button when they want it.
- **Kept**: when the operator asks to keep a design, write it to
  `design/<name>.html` in the project folder and open that path.
- Change it with `Write`, `Edit` or `MultiEdit`: those refresh the canvas. A
  shell command (`sed`, `cat >`) does not — call `ui_canvas_open` again after one.
- Same `panel_id` = the same canvas; another `path` replaces what it shows.

## The file

One HTML file, one `<template data-board>` per board, at most 512 KB and 24
boards:

```html
<!doctype html>
<html data-knob-theme="light|dark">
<title>Sign in</title>
<style>
  body { margin: 0; font: 15px system-ui, sans-serif; }
  [data-theme="dark"] body { background: #111; color: #eee; }
</style>
<template data-board="signin" data-title="Sign in" data-w="390" data-h="844"
          data-knob-error="none|wrong-password">
  <style>.error { display: none } [data-error="wrong-password"] .error { display: block }</style>
  <input placeholder="Email"><p class="error">Wrong password</p>
  <a href="#home">Sign in</a>
</template>
<template data-board="home" data-title="Home" data-w="390" data-h="844">
  <p>Welcome back</p>
</template>
</html>
```

| Part | Rule |
|---|---|
| `data-board` | slug, unique in the file |
| `data-title` | shown above the board; default the id |
| `data-w`, `data-h` | px, 120..4000; default 1280 × 800 |
| `data-x`, `data-y` | px on the canvas; without both, boards go left to right |
| `<style>` outside a board | copied into every board |
| anything else outside a board | ignored |

Write each board as a page: its own `body`, `100vh`, `position: fixed`,
scripts and styles all work.

## Knobs before asking

`data-knob-<name>="a|b|c"` is a control the operator switches without a turn:
on `<html>` for every board, on a board for that one. 2..8 options of up to 24
characters, up to 6 knobs per scope; the first option is the start. The choice
reaches the board as an attribute of its root (`<html data-theme="dark">`):
select on it in CSS, or listen for `knob` on `document`
(`detail: { name, value }`). A theme, an empty or full state, copy A or B:
make it a knob. A different layout: a sibling board.

## Flows

- `<a href="#<board>">` moves the operator's view to that board: a flow across
  screens is boards and links. Any other navigation is dropped.
- A flow that carries state (a cart filling up, a wizard) lives in one board,
  as script. Nothing is shared between two boards, and a board whose
  `<script>` you change starts over.

## The cage

Each board runs alone, sandboxed: no network, no web font, no remote image, no
`eval`, no storage. Use system font stacks, inline SVG and `data:` images.

## Comments

The operator comments on an element or a whole board at any point of a flow and
sends them all at once. They arrive in this terminal as one message:

```
Canvas comments on design/checkout.html (2):

1. board "pay" (line 14), <button class="primary"> "Pay now" [theme=dark] after: click "Add" > open board "pay"
   Too low on the screen.
2. board "cart" (line 6), whole board
   Show the empty state first.
```

Each names the board and the line its `<template>` opens on, the element, the
knobs they had chosen and the steps they took. Address them by editing the
file; the canvas follows. Do not open it again, and do not answer in a panel.

## Cost

Every board is text you write, and read again after a compaction.

- Start in low fidelity: few boards, plain boxes, one shared `<style>` outside
  the boards. Add detail only where the operator comments.
- A variant is a knob, not a copied board.
- Change the file with small `Edit`s; never rewrite it.
- After a compaction, read from the line a comment names (`Read` with an
  offset), not the whole file.
- The 512 KB cap protects the app, not your context: a file that size costs
  over 100k tokens to read.
