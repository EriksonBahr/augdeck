# F46 — canvas panel: boards from a design file, used and commented on live

Phase: 7 · Effort: L · Depends on: F17 (cage), F38 (expanded panel), F39 (typing a review into the session)
Contracts: C3 4.3.0 (`ui_canvas_open`, "Design file", kind `canvas`) · C1 3.3.0 (`canvas.save`,
`canvas.send`, "Canvas") · C2 2.1.0 (canvas refresh) · C6 5.3.0 (no panel zoom on a canvas) · **No storage change**: the panel's content
holds the file's text · **No new key**
Ownership: `packages/daemon/src/canvas/**`, `packages/daemon/src/composer/**`, `packages/daemon/src/review/**` (the shared paste), `packages/daemon/src/mcp/{tools,instructions,index}.ts`,
`packages/daemon/src/hooks/**` (one observer), `packages/daemon/src/server.ts` (one line),
`packages/daemon/src/feedback/origin.ts` (pins), `packages/shared/**`,
`packages/ui/src/panels/kinds/canvas/**`, `packages/ui/src/panels/kinds/index.tsx` (one entry),
`packages/ui/src/state/**` (the two asks), `packages/ui/src/panels/PanelHost.tsx` (zoom),
`plugin/skills/augdeck-canvas/**`, `plugin/skills/augdeck/SKILL.md` (one route), `e2e/**`

## Goal

- A screen or a flow was shown as one `html` panel: one page, resent whole on every change, with
  comments typed by hand into the terminal.
- Target: several boards side by side on a canvas the operator pans and zooms; each board is a
  working page (buttons, links between boards, a flow with state); the operator comments at any
  point of the flow and sends the lot in one message; the agent edits the file and every edit
  lands on the canvas without losing the operator's place.
- Not an editor: the operator never changes the design by hand. The agent is the editor.

## Decisions

| Decision | Why |
|---|---|
| The design is a file the model edits with its own tools, opened by path | an `Edit` costs a few lines; each one is a visible step; the file can be kept in the project |
| One HTML file, one `<template>` per board | plain HTML, no template language, nothing to compile under the cage's CSP |
| One caged iframe per board | a board is written as a page: `body`, `100vh`, `position: fixed`, its own scripts and styles |
| Refresh from the `PostToolUse` hook, not a file watcher | the daemon already receives it; nothing to poll, nothing to leak |
| Variation by knobs and by sibling boards | switching costs no turn |
| The viewer writes nothing into the file | no write-back, no merge, no conflict but the save target |
| Comments live in the viewer until sent | one message type less; lost on reload, said under Limits |

## Scope of the work

### 1. Shared

- `canvas` joins `panelKindSchema`; `toolPanelKindSchema` excludes it, as it does `app`.
- `canvasContentSchema` (C3 `Content["canvas"]`), `canvasCommentSchema` (C1 `CanvasComment`),
  limits as constants: `CANVAS_MAX_BYTES = 512 * 1024`, `CANVAS_BOARDS_MAX = 24`,
  `CANVAS_COMMENTS_MAX = 50`, `CANVAS_BODY_MAX = 2000`, `CANVAS_TRAIL_MAX = 10`.
- `canvas.save`, `canvas.send`, `canvas.save.ok`, `canvas.send.ok` in the protocol.
- Golden fixtures, valid and invalid: the four messages, and a `panel.upsert` of kind `canvas`.

### 2. Daemon: `canvas/` (one module)

| Export | Job |
|---|---|
| `readDesign(path, cwd)` | resolves, checks (regular file, `.html`/`.htm`, size, at least one board), returns `{ path, draft, html, boards }` or a problem; the only place that reads a design file |
| `composeCanvasComments(canvas, cwd, comments)` | pure: the C1 message from the panel's `path` and `html`, board lines found in the text, control characters removed |
| `attachCanvas(ctx, panels, hooks)` | registrar: `canvas.save`, `canvas.send` on the bus; the refresh on the hook ingest |
| `openCanvas(deps, sid, input)` | what `ui_canvas_open` calls: read, upsert, result |

- Board count in the daemon is a count of opening tags (`<template` carrying `data-board`); the
  daemon has no DOM and validates nothing else of the file. The viewer reports what it cannot draw.
- Refresh: an observer of `PostToolUse` (`Write`, `Edit`, `MultiEdit`) compares the resolved
  `tool_input.file_path` with the paths of that session's `canvas` panels; on a match, read again;
  upsert only when `html`, `problem` or `saved` changes.
- `saved` is recomputed on every read of a draft: the sha256 of `html` against `savedHash`.
- `canvas.save`: C1 "Canvas", checks in the order the errors are listed.
- `canvas.send`: the same PTY write as `review.send` (bracketed paste, then `CR`), through
  `packages/daemon/src/composer/` (`stripControl`, `submitToComposer`), which `review/` uses too.
- MCP: `ui_canvas_open` in `tools.ts`; `ui_panel_upsert` refuses `kind: "canvas"` naming the tool;
  the instructions gain the C3 4.3.0 line, pinned by the existing test, within the 2 KB cap.

### 3. Plugin

- `plugin/skills/augdeck-canvas/SKILL.md`: when to open a canvas, the file format with one small
  example, knobs before asking, links for flows, state in one board, what the cage forbids, where
  to write a draft (outside the project, in the session's own scratch or temp folder) and where a
  file the operator asked to keep goes (`design/`), how comments arrive and what to do with them.
- `plugin/skills/augdeck/SKILL.md`: one route to it. Nothing restated.

### 4. Viewer: `packages/ui/src/panels/kinds/canvas/` (one module)

| Part | Job |
|---|---|
| `parse.ts` | pure: file text → shared styles, knobs, boards (id, title, size, place, knobs, source), problems. Unknown attributes and bad values fall back to the default and are listed, never thrown |
| `layout.ts` | pure: places boards without `data-x`/`data-y`; bounds of all boards |
| `camera.ts` | pure: pan, zoom about a point (0.05..4), fit a rectangle |
| `patch.ts` | pure: previous and next source of one board → operations addressed by element path, or `reload` |
| `frame/` | the caged document for one board and the script the host injects into it, before the board's content; one file names every host⇄frame message |
| components | canvas, board, toolbar; server state from the store, no fetch |

- **Cage**: the F17 wrapper and CSP, reused, not copied. Messages are accepted only from the
  board's own `contentWindow`.
- **Camera**: one per panel, kept while the panel lives. Drag on the background and plain wheel
  pan; `ctrl`/`cmd` + wheel and pinch zoom about the pointer. Toolbar: `−`, the percentage, `+`,
  as the panel zoom draws them (F41), and fit all. `−`/`+` go to the next stop of 5, 10, 25, 33,
  50, 67, 75, 100, 125, 150, 200, 300, 400 %, about the centre of the view, and are disabled at
  the ends; the percentage is a button back to 100 %. The first show fits all boards. A file
  change never moves it.
- **`esc`**: with the panel expanded (F38), `esc` closes it from anywhere in the canvas: the
  toolbar, a knob, the background after a pan, inside a board, inside a board's text field. A
  comment box or the comment toggle takes the first `esc`; the next one closes.
- **Toolbar**, three zones, drawn with the theme's tokens and the app's icons (no emoji):

  | Zone | Where | Holds |
  |---|---|---|
  | view | left | the zoom group `−`, percentage, `+`; **Fit** |
  | act | right | **Comment** (a toggle, pressed and reading **Commenting** while on); for a draft, **Save** as the one primary button, then **Saved** |
  | vary | a second row named **Variations**; in the first row when the panel is wide enough to hold all three zones | the file's knobs; the working presence at its end |

  - The first row never wraps. Under 640 px of toolbar the labels are the short ones (**Save**,
    **Saved** with `design/<file>` as its tooltip); wider, **Save to project** and
    **Saved · design/<file>**. Under about 340 px **Fit** shows its icon alone; under about 285 px
    the first row scrolls sideways, as the panel tabs do.
  - Variations join the first row whenever the three zones fit, whatever the labels.
  - A refused save (**Overwrite** / **Keep it**, or the error) is a row of its own under the first.
  - The **Variations** row is absent when the file has no knob and the session is not working.
  - While commenting, a strip under the first row reads `Click an element or a board title to
    comment · Esc cancels`.
  - The working presence does not use the `needs_you` colour (F42).
- **Knob control**: a knob of 2 or 3 options is a segmented control, of 4 or more a select; the
  same control in the toolbar and beside a board's title.
- **Board**: title above it, its knobs beside the title (file knobs in the toolbar). Scaled by one
  CSS transform on the layer that holds every board.
- **Use is the default**: clicks reach the board. Inside a board, plain wheel scrolls what can
  scroll and otherwise pans the canvas; zoom gestures always reach the canvas.
- **Knobs**: a control per knob; a change sets the attribute on the board's root and fires `knob`.
  The values are the viewer's and survive a board's restart.
- **Links**: `#<board>` fits the camera to that board. Other navigation is dropped inside the frame.
- **Live update**: per board, `patch.ts` compares the previous and the new source. Attribute, text,
  style and subtree changes are applied to the live page at the same element path, so what a
  script changed at run time stays. A changed `<script>`, or a path the live page no longer has,
  restarts that board alone. Changed elements get an outline and a `Claude` tag for about a
  second (up to 5 per update; no animation under reduced motion).
- **Presence**: the toolbar says the agent is working while the session's state is `working` (C4).
- **Problems**: `problem` from the daemon and the parser's own list show as one notice over the
  last good render.
- **Lifecycle**: hidden panel = no iframe in the DOM (F17). Expanded (F38) works as for any kind.
- Chrome colours and type come from the theme module (F42); the boards' content is the model's.

### 5. Viewer: comments and save (same module)

- **Comment**: a toolbar toggle. While on, the element under the pointer is outlined and a click
  picks it instead of using it; the board's title picks the whole board. A box takes the body;
  the toggle turns off after one comment, and the board is as the operator left it.
- A picked element is named by its opening tag as rendered (cut to 300 characters) and the first
  120 characters of its text.
- **Trail**: while a board is used, the frame reports each click on an interactive element
  (`click "<text>"`) and each board link followed (`open board "<id>"`); the viewer adds each
  restart (`board "<id>" restarted`) and knob change (`set <knob>=<value>`). A comment takes the
  last 10 and every knob value its board showed. The trail empties after a send.
- **Pending list**: numbered pins on the boards, a list with delete, **Send n comments** →
  `canvas.send`. On `.ok` the list empties; on an error it stays and the error shows.
- **Save**: shown for a draft. **Save to project** while `saved` is not true; then the project
  path, relative. `target_changed` asks before `force`.

### 6. End to end: `e2e/features/canvas.feature`, tag `@canvas`

- The agent opens a canvas from a file of two boards: the panel shows both titles.
- The agent edits one board's text: the board shows it, and a counter the board's script wrote
  before the edit is still there.
- The operator comments on an element and sends: the session receives the message.
- The operator saves a draft: the file is under the session folder's `design/`.

## Limits (said in the UI or the skill where the operator or the model would trip)

- No web font and no remote image: the cage has no network. System font stacks, inline SVG, `data:` images.
- Nothing is shared between two boards, and nothing a board holds survives its restart or the
  panel being hidden.
- Pending comments and the camera are the viewer's: a window reload loses them.
- A file changed by a shell command is not noticed until `ui_canvas_open` is called again.
- The viewer never writes the design file; chosen knob values are not stored in it.
- No import from or export to Figma or any other design tool.

## Acceptance

1. `ui_canvas_open` on a file of three boards → one panel, three boards, placed as the file says or left to right.
2. Each refusal of the tool is `isError` with the one line C3 lists; `ui_panel_upsert` with `kind: "canvas"` names the tool.
3. An `Edit` of the file by the session updates the panel with no other call; an identical text sends nothing.
4. A deleted file shows the last render with a notice; writing it again clears the notice.
5. A text or attribute change reaches the live page without restarting the board (a value its script set stays); a script change restarts only that board.
6. A knob switches with no message to the daemon; its value survives a restart of the board.
7. `#<board>` fits the camera to that board; a link to anywhere else does nothing.
8. A comment made mid-flow carries board, element, knobs and trail; `canvas.send` types the C1 message once and starts the turn.
9. `canvas.save` writes `<cwd>/design/<name>`; a second save overwrites it; a target changed by someone else is kept until `force`.
10. `fetch`, `window.top`, cookies and `eval` fail inside a board (read from the page, not through CDP).
11. Expanded, `esc` closes from the toolbar, a knob, the background after a pan and inside a board; with the comment toggle on it turns the toggle off first.
12. Human checks: pan, zoom and pinch on a trackpad; the feel of an edit landing; the outline and tag on a changed element; the canvas in the expanded panel.
