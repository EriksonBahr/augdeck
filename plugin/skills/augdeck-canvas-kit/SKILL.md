---
name: augdeck-canvas-kit
description: Use when writing a canvas design folder that has no product CSS behind it and the pages need a clean, consistent look in light and dark without writing styles. Holds the kit's class table.
---

# Canvas kit

## When

A design folder with no project stylesheet to link. A design that links the project's own CSS
does not need it.

## How

1. Copy `kit.css` from this skill's folder into the design folder.
2. In each page: `<link rel="stylesheet" href="kit.css">` (from a section: `../kit.css`).
3. On each page's `<html>`: `data-knob-theme="light|dark"`. Light is the default.

Buttons, inputs, selects and links look right with no class.

| Class | Does |
|---|---|
| `stack` | column with a gap; on `<body>` it also pads the page |
| `row` | wrapping row, centred, with a gap |
| `card` | padded surface with a border |
| `btn` | button look, on `<a>` too |
| `primary` | with `btn` or on `<button>`: the one main action |
| `ghost` | with `btn` or on `<button>`: borderless, accent text |
| `muted` | secondary text |
| `badge` | small rounded label |
| `divider` | 1 px rule (`<hr class="divider">`) |
| `grow` | takes the room left in a `row` |
| `center` | centres its content both ways |
