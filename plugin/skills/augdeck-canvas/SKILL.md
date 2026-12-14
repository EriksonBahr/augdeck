---
name: augdeck-canvas
description: Use before ui_canvas_open, and whenever the operator wants to see a screen, a flow across screens, a layout or a set of variants before it is built - a mock, a wireframe, "show me how it would look", "draw it first", "compare the options" - or to continue a design kept in design/. Covers the two forms (one HTML file, a folder of pages), knobs, links, linked stylesheets, the cage, where a draft and a kept design go, and the comments the operator sends back.
---

# AugDeck canvas

A canvas shows boards the operator pans, zooms, uses as real pages and comments
on. You write files, open them once, and every later `Edit` lands on the canvas
without losing the operator's place.

Load the tool first: `ToolSearch select:mcp__plugin_augdeck_augdeck__ui_canvas_open`.

```
ui_canvas_open(panel_id: "checkout", title: "Checkout", path: "/tmp/<scratch>/checkout")
→ { ok: true, panel_id: "checkout", boards: 3, draft: true }
```

For a screen, a flow or a layout before it is built, and variants to choose
between. Not for a diagram (`mermaid`) or a chart that changes as work runs:
see `augdeck-panels`.

Lay each board out for its own width: a desktop board is not the phone one
stretched, and nothing is wider than the board (no sideways scroll).

## Which form, where

- **One file** for a sketch. **A folder of pages** for a design that grows, is
  kept, or uses the project's CSS.
- **Draft**: outside the project, in this session's scratch or temp folder
  (`draft: true`); the operator copies it into `design/` with a button.
- **Kept**, or linking the project's CSS: in the project's `design/`.
- Continuing a folder: read its `README.md` first, and keep it current: the
  request, what was decided, what is open.
- Change files with `Write`, `Edit` or `MultiEdit`. A shell command (`sed`,
  `rm`, `mv`) is not seen: call `ui_canvas_open` again after one.
- Same `panel_id` = the same canvas; another `path` replaces what it shows.

## One file

One `<template data-board>` per board, up to 24 boards and 512 KB:

```html
<!doctype html>
<html data-knob-theme="light|dark">
<style>[data-theme="dark"] body { background: #111; color: #eee }</style>
<template data-board="signin" data-title="Sign in" data-w="390" data-h="844"
          data-knob-error="none|wrong-password">
  <input placeholder="Email"><a href="#home">Sign in</a>
</template>
<template data-board="home" data-title="Home" data-w="390" data-h="844">…</template>
</html>
```

- `data-board` a unique slug; `data-title` defaults to it; `data-w`/`data-h`
  120..4000 px (default 1280 × 800); `data-x`/`data-y` or left to right.
- A `<style>` outside the boards goes into every board; anything else outside is ignored.
- Write each board as a page: `body`, `100vh`, `position: fixed`, scripts and styles work.

## A folder of pages

```
design/checkout/
  README.md          for the next session; not shown
  01-cart.html       a page = a board
  02-payment.html
  errors/            a subfolder = a section, a titled row
    01-declined.html
```

```html
<!doctype html>
<html data-w="390" data-h="844" data-knob-theme="light|dark">
<title>Cart</title>
<link rel="stylesheet" href="kit.css">
<body> … <a href="02-payment.html">Continue</a>
```

- A page is an `.html`/`.htm` file in the folder or one subfolder down; a name
  starting with `.` or `_` is skipped. Order is by name: prefix `01-`, `02-`.
  Up to 24 pages; pages and stylesheets together up to 1 MB.
- The title is `<title>`; size and knobs go on `<html>`. A knob on several
  pages is one control.
- A page is a whole document: it opens and links in a plain browser too.

## Stylesheets

- `<link rel="stylesheet" href="….css">`, relative, in a page or outside the
  boards of a file, applies before the page's own `<style>`. Its target must be
  inside the design's folder or the project: up to 256 KB, 8 per design. One
  that fails is left out and named in a notice; the boards draw without it.
- `@import` and `url()` load nothing in it; `data:` works.
- A ready base (reset, tokens, a few classes): the `augdeck-canvas-kit` skill.

## Knobs before asking

`data-knob-<name>="a|b|c"`: a control the operator switches without a turn,
on `<html>` for every board or on one board. 2..8 options of up to 24
characters, up to 6 per scope; the first is the start. It reaches the board as
an attribute of its root (`<html data-theme="dark">`): select on it in CSS, or
listen for `knob` on `document`. A theme, a state, copy A or B: a knob. A
different layout: another board.

## Flows

- A flow across screens is boards and links: one board per screen or step, so
  the operator sees every step at once and comments on any. A link to another
  board (`#<board>`) or page moves the view there; any other navigation is dropped.
- Script is for what changes within a screen (a cart filling up, a form).
  Nothing is shared between boards; a board whose `<script>` changes starts over.

## The cage

No network, web font, remote image, `eval` or storage. Use system fonts,
inline SVG, `data:` images.

## Comments

The operator's comments arrive in this terminal as one message:

```
Canvas comments on design/checkout.html (2):

1. board "pay" (line 14), <button class="primary"> "Pay now" [theme=dark] after: click "Add" > open board "pay"
   Too low on the screen.
2. board "cart" (line 6), whole board
   Show the empty state first.
```

A folder's item names `page "<file>"`, with no line. Address them by editing
the files; do not open it again, and do not answer in a panel.

## Cost

Every board is text you write, and read again after a compaction.

- Start in low fidelity; add detail only where the operator comments.
- A variant is a knob, not a copied board. Change files with small `Edit`s.
- After a compaction, read from the line or the page a comment names.
