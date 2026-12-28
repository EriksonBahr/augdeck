# C3 — The `augdeck` MCP server and its tools

Version: 4.6.0 · Consumers: F06 (config), F08, F09, F10, F15, F17, F31, F32, F35, F37, F39, F46, F49 · Edited only by the orchestrator.

## Server

- Name: `augdeck`. Transport: **streamable HTTP** at `http://127.0.0.1:${AUGDECK_PORT}/mcp`, via `@modelcontextprotocol/sdk`. A single process for all sessions.
- **Session identity**: header `x-augdeck-session`. Config in the plugin (`plugin/.mcp.json`) with env expansion: `"headers": { "x-augdeck-session": "${AUGDECK_SESSION}" }`. Fallback (if expansion does not work in the current version): a 30-line stdio→HTTP shim that reads `AUGDECK_SESSION` from the env — decision documented in F06.
- Call without a valid header → tool result `isError` with a clear message.
- **Tool namespace in the client** (verified live in F06, Claude Code 2.1.220): because it comes from
  a plugin, the server registers as `plugin:augdeck:augdeck` and the tools show up as
  `mcp__plugin_augdeck_augdeck__<tool>` — e.g.: `mcp__plugin_augdeck_augdeck__ui_status`. Any
  permission rule, `allowed-tools` or hook matcher written as `mcp__augdeck__*`
  **never fires**. The tool names themselves (`ui_status`, …) remain immutable.

## Server `instructions` (max. 2KB, triggers at the start — exact text; F15 may refine via the orchestrator)

```
AugDeck renders UI around this terminal session. Use it to keep the human
operator oriented.

START HERE: before the first substantive tool call of any task, read the
`augdeck` skill - it defines when to render UI and when not to. These tools may
arrive deferred; load them with ToolSearch before the first call.

WHEN TO USE:
- ui_panel_upsert: multi-step work -> keep ONE tasklist panel (panel_id
  "tasks") updated; explaining architecture/flows -> mermaid panel; summarizing
  a change -> markdown or diff panel. UPDATE existing panel_ids instead of
  creating new ones.
- ui_app_upsert: a panel that must change while the operator watches, or that
  needs a button -> send the view once, then patch it with ui_app_state.
- ui_canvas_open: a screen, flow or layout to look at before building it ->
  write it as HTML boards, one file or a folder of pages (the `augdeck-canvas`
  skill has the format), open it once, then just edit - the canvas follows.
- ui_status: one-line current goal, update on milestones.
- ui_glossary: your answer numbers or names things and then cites them by that
  label ("item 2", "option B", "phase 1", "the first level"), or cites a task
  or ticket id -> right before writing it, declare what each label stands
  for; the operator hovers the label wherever it comes up again.

RESTRAINT: no panel for trivial answers; max ~3 live panels; the terminal
already shows your prose - panels are for what text scrolls away from.
The operator opens the working tree's diff themselves - send a diff panel
only for a change that is not the working tree (a pull request, a commit
range) or when asked.
REVIEWING a change: one diff panel per change, your findings as `comments`
on its lines, the same panel_id updated as you go. The operator adds their
own and sends them all back to you here in one message.
```

## Tools

### `ui_panel_upsert` — creates/updates a panel

```ts
input:  { panel_id: slug, title: string(<=60),
          kind: "markdown"|"mermaid"|"diff"|"table"|"tasklist"|"progress"|"stack"|"other"|"html",
          content: Content[kind], placement_hint?: "context"|"sidebar",
          pin?: boolean }
result: { ok: true, panel_id }

Content["markdown"] = string (GFM)
Content["mermaid"]  = string (plain mermaid code, no fence)
Content["diff"]     = { unified: string, comments?: DiffComment[] }
                    | { files: DiffFile[], comments?: DiffComment[] }   // see "Diff content" below
Content["table"]    = { columns: string[], rows: (string|number)[][] }
Content["tasklist"] = { tasks: [{ id, title, status: "todo"|"doing"|"done"|"blocked", note? }] }
Content["progress"] = { label?: string(<=80), current: number, total?: number,
                        unit?: string(<=20), latest?: string(<=120),
                        state?: "running"|"done"|"failed" }   // total absent = indeterminate
Content["stack"]    = { items: Component[] }   // 1..20
Content["other"]    = { label?: string(<=80), data: unknown }   // data <=32KB serialized
Content["html"]     = { html: string }   // one-shot markup, no state
```

**Schema exposed to the model**: `content` is a union of the real shapes per kind, each arm with an
example in the description — the JSON Schema enumerates the vocabulary instead of hiding it behind a
hint in prose. The discriminated union over the `{kind, content}` pair would be better, but the current
SDK emits `properties: {}` for a union at the top of `inputSchema`; the kind↔content pairing is
validated in the handler and returns an actionable `isError` (rule 1). Verified by inspecting the
real `tools/list`, not only by a test.

#### Diff content (4.1.0)

```ts
DiffFile = { path, unified: string,
             oldPath?: string,                                   // a rename
             status?: "added"|"modified"|"deleted"|"renamed",
             additions?: number, deletions?: number,
             generated?: boolean, binary?: boolean,
             omitted?: boolean }     // counts only; `unified` is ""
```

- Every optional field may be left out: the viewer derives status and counts from `unified`.
- `source: { kind: "git", scope: "uncommitted"|"branch", base?: string }` sits beside `files`
  and is written by the daemon alone (C1 `git.diff`); the tool refuses a `content` carrying it.
- `panel_id: "augdeck-diff"` is the daemon's (C1 `git.diff`): the tool refuses it.
- One panel per change under review: a second pull request is a second `panel_id`.

#### Review comments (4.2.0, F39)

```ts
DiffComment = { id: slug, path, line: int>=1, side?: "new"|"old",      // default "new"
                body: string(1..2000), severity?: "bug"|"question"|"suggestion" }
ReviewDraft = { id, path, line, side: "new"|"old", body: string(1..2000), createdAt }
```

- `comments` (up to 200) are the agent's findings, shown under their lines. The agent sends the
  whole list on every upsert; an `id` it keeps is the same comment.
- `review: { drafts: ReviewDraft[], dismissed: string[], sent: string[] }` sits beside
  `comments` and is the daemon's (C1 "Review"): the tool refuses a `content` carrying it, and an
  upsert of an existing panel keeps the stored `review`.
- The operator's drafts and the comments they kept reach the model as one message in the
  terminal (C1 `review.send`), never through a tool result.

Same `panel_id` (per session) = in-place update. Zod validation per kind; invalid content → `isError` with the validation error (the model fixes it and calls again). Convention: task board = `panel_id: "tasks"`, kind `tasklist`.

### Components (kind `stack`)

Vocabulary — where each concept lives and why:

| Concept | Where | Semantics |
|---|---|---|
| `text` | kind `markdown` or `stack` item | GFM block |
| `hint` | `stack` item | secondary text (guidance, not content) |

```ts
Component =
  | { type: "text",   md: string }
  | { type: "hint",   text: string(<=200) }
  | { type: "divider" }
  // embedded typed kinds — the block stays typed inside the stack:
  | { type: "progress", ...Content["progress"] }
  | { type: "table",    ...Content["table"] }
  | { type: "tasklist", ...Content["tasklist"] }
  | { type: "mermaid",  src: string }
```

**Kind `other` — the escape hatch that reports itself.** Last resort, when no typed kind
fits. The renderer is generic (path→value, collapsed after 12 lines) and
deliberately **worse** than a typed kind: a comfortable `other` would mean nobody ever asks for the
real component. Every use fires a `missing_component` auto-feedback (F24, `fileAuto`)
carrying **the shape — keys and types, NEVER values** — with dedup by shape-hash, so N
identical panels become one report. `data` is required: if optional, that arm would match any
object in the union and silently weaken the validation of all the other kinds.

**Freedom ladder.** Extending a component is **composing it** in a `stack` with narrative around
it — never redrawing it. The embedded blocks remain typed, so the rail
badge, animation and (in the future) automatic collection keep working; a drawing in markdown
or in HTML loses all of that. Embeddable: `progress`, `table`, `tasklist`, `mermaid`.
**Out, with a reason**: `diff` (heavy and not virtualized — deserves its own panel), `html` (it is
rung 3 and a trust boundary; embedding it here would smuggle iframe freedom into
rung 2) and `stack` inside `stack` (no recursion: nesting has to be limited for the
render to be predictable).

### `ui_app_upsert` — creates/updates a live panel

```ts
input:  { panel_id: slug, title: string(<=60),
          view: string(<=64KB), state: object(<=32KB serialized),
          placement_hint?: "context"|"sidebar", pin?: boolean }
result: { ok: true, panel_id }
```

A tool of its own, and not a `kind` of `ui_panel_upsert`, for a measured reason: **a tool description is
in the context of every session, a skill loads conditionally**. As an enum value, `app` was only
discovered by whoever read the schema carefully — and the result the operator observed was the
model delivering a table and text where an app fit. A name of its own is the affordance.

**Single door**: `app` leaves the `ui_panel_upsert` enum, which now points here in its own
description. Two doors to the same room diverge.

**The `kind` `"app"` stays on the wire** (C1 `Panel`, C5 `content_json`, the UI renderer). What changes is
only the model's input surface — nothing in persistence or protocol moves.

A button lives inside the view and talks back with `augdeck.action` (below).

### `ui_app_state` — updates without resending the view

```ts
input:  { panel_id: slug, patch: object }
result: { ok: true, panel_id }
```

**`patch` is a shallow merge.** A top-level key present replaces; a key with value `null` is removed;
an absent key stays as is. Nested objects and arrays are replaced **whole** — there is no deep
merge, because deep merge on arrays has no obvious answer and predictability is worth more than the
savings. Whoever wants to swap a list item sends the list.

A panel that does not exist, or exists but is not `app`, returns `isError` saying which of the two — and the
text names `ui_app_upsert` as the creation path.

The gain is the reason the pair exists: the view travels **once**; from then on an update costs
tens of bytes instead of resending the panel. It was the recorded complaint that panels rot
because updating is expensive and `ui_status` costs one line.

### What the view can use

It runs inside the F17 cage (`sandbox="allow-scripts"`, `default-src 'none'`, no network, no
access to the host). The host injects the runtime **before** the model's script; the model never writes it:

```ts
html`...`                      // htm: template literal, no JSX and nothing to compile
augdeck.view(state => vnode)   // registers the render function; called on every state change
augdeck.state                  // current state (read)
augdeck.action(name, payload)  // talks back to the daemon
```

**There is no `eval`.** The CSP allows inline script and forbids `unsafe-eval`, and that is why the view
arrives as script and the update arrives as data. Any design that needs to compile at
runtime is out — it would loosen the cage F17 proved closed.

The view must **tolerate state it does not know**: a patch can arrive with a new field before a
new view. An exception in the view cannot become a white rectangle — the UI shows the error and offers to
reload.

### View-local state (3.2.0)

Besides `html` and `augdeck.*`, the host exposes preact's hooks as globals: `useState`,
`useEffect`, `useMemo`, `useRef`.

**They only work inside a component**, never in the function passed to `augdeck.view` — it returns a
tree, it is not a component, and a hook there breaks. The pattern is `html\`<${Section} path=${p} />\``.

They exist because there are two kinds of state and mixing them up costs a full round trip through the model:
what belongs **to the work** (the data) lives in `augdeck.state` and arrives via `ui_app_state`; what belongs
**to looking** (open section, chosen tab, typed filter) lives in the hook and responds on click.
Opening a section is not the model's business.

### Shape first, content by iteration (3.2.0)

The panel should be born with the **shape** and the little that is already known, and be enriched by
`ui_app_state` while the work happens — not assembled whole at the end. That is what swaps "the
operator waits and receives a report" for "the operator watches the work fill in".

This requires distinguishing three cases that today collapse into `undefined`: **not asked yet**, **fetching**
and **does not exist**. `null` **does not work** for "fetching": in a patch, `null` is precisely
what removes the key. So the reserved key is:

```ts
state.pending: string[]   // paths in flight, e.g. ["stats", "tree.raw"]
```

Convention, not mechanism: the host does not read `pending`, the view is what draws the skeleton. Reserved in the
contract so every panel uses the same name instead of each model inventing its own.

Cadence: each patch is a tool call. Hydrating 50 fields one by one is 50 calls — the same
rule as `progress` applies, a few units at a time.

### Operator action reaching the model (3.2.0)

`augdeck.action` always published `panel.action` (C1) and died there in a log. A panel with drill-down
("see sample") needs the click to come back to the model, and the path is the session's composer:
one line written **without submitting**.

```ts
ui_app_upsert(..., on_action?: "off" | "prefill" | "ask")   // default "off"
```

- `off` — log only. It is today's behavior, and it is the default **on purpose**: the terminal is the operator's, and an
  old panel does not start writing into it because of an upgrade.
- `prefill` — one line in the composer; the operator presses Enter. They review before spending a turn.
- `ask` — submits and starts the turn. Only where the click **already is** the unambiguous intent, like a
  "see sample" button the model itself drew.

The line names panel, action and payload in one short sentence; the full payload never goes to the
terminal, so it stays out of the model's context until the operator puts it there.

### `ui_canvas_open` — shows a design file as a canvas (4.4.0, F46)

```ts
input:  { panel_id: slug, title: string(<=60), path: string,
          placement_hint?: "context"|"sidebar", pin?: boolean }
result: { ok: true, panel_id, boards: number, draft: boolean }
```

- `path` names a design file or a design folder (below); a relative one is resolved against the
  session's `cwd`.
  The content never travels through the tool: the model writes the file with its own file tools,
  so a change is an `Edit` of a few lines and the operator watches it land.
- **Single door**: there is no inline-content variant, and `canvas` is not a value of
  `ui_panel_upsert`'s `kind`.
- Same `panel_id` = the same panel, read again; a different `path` replaces what it shows and
  forgets `savedTo`, `savedHash`, `saved`.
- `isError`, one actionable line each: the path is neither a readable regular file nor a folder;
  a file's name does not end in `.html` or `.htm`; a file is over 512 KB, a folder's pages and
  stylesheets together over 1 MB; it has no board (the message shows the opening tag of one, or
  for a folder says it holds no page); `panel_id` is `augdeck-diff` (reserved, 4.1.0); `panels.html` is off in `config.json`
  (boards run in the cage `html` and `app` run in, so revoking one revokes all three).
- `draft: true` = the file is outside the `cwd`. The operator can copy a draft into the project
  with a button (C1 `canvas.save`); the tool never writes.
- `ui_panel_remove` closes it like any panel. The file is left alone.

**The `kind` `"canvas"` is on the wire only** (C1 `Panel`, C5 `content_json`), written by the daemon:

```ts
Content["canvas"] = { path: string,                 // absolute: the file, or the folder
                      draft: boolean,
                      html: string,                 // a file: its text as last read, <=512KB; a folder: ""
                      pages?: CanvasPage[],         // a folder (4.5.0): its pages in show order, up to 24
                      styles?: CanvasStyle[],       // 4.5.0: the linked stylesheets that were read, up to 8
                      notes?: string[],             // 4.5.0: up to 8 lines of string(<=200): what was left out and why
                      problem?: "missing"|"too_large"|"no_boards",
                      savedTo?: string,             // draft: absolute path of the project copy
                      savedHash?: string,           // sha256 hex: a file, the text the copy was written with; a folder, the copy as the save left it (C1 "Canvas")
                      saved?: boolean }             // draft: the project copy equals the draft

CanvasPage  = { file: string(1..200), html: string }   // `file` relative to `path`, `/`-separated: "02-pay.html", "errors/01-declined.html"
CanvasStyle = { file: string(1..300), css: string }    // `file` relative to the design's folder (a file's own folder), may start with "../"
```

#### Design file (4.4.0)

One HTML file, one `<template>` per board:

```html
<!doctype html>
<html data-knob-theme="dark|light">
<title>Checkout</title>
<style>/* outside a board: copied into every board */</style>
<template data-board="cart" data-title="Cart" data-w="390" data-h="844" data-knob-state="empty|full">
  <style>…</style> … markup … <script>…</script>
</template>
<template data-board="pay" data-title="Payment" data-w="390" data-h="844">…</template>
</html>
```

| Part | Rule |
|---|---|
| `data-board` | slug, unique in the file; up to 24 boards |
| `data-title` | shown above the board; default the id |
| `data-w`, `data-h` | px, 120..4000; default 1280 × 800 |
| `data-x`, `data-y` | px on the canvas; a board without both is placed after the previous one, left to right, 80 px apart |
| `data-knob-<name>="a\|b\|c"` | a control the operator switches without a turn: on `<html>` for every board, on a board for that one (the board's wins). Name a slug; 2..8 options of up to 24 characters; up to 6 per scope. The first option is the start |
| `<style>` outside a board | copied into every board, before its content |
| anything else outside a board | ignored |

- Each board runs alone in the F17 cage (`sandbox="allow-scripts"`, `default-src 'none'`, inline
  script and style, `img-src data:`): no network, no web font, no `eval`, no storage, nothing
  shared between two boards.
- Knobs reach the board as attributes of its root: `<html data-theme="light">`. CSS selects on
  them; a script may listen for `knob` on `document` (`detail: { name, value }`).
- `<a href="#<board>">` moves the operator's view to that board: a flow across screens is boards
  and links. A flow that carries state lives in one board, as script. Any other navigation is
  dropped.
- The operator uses a board as a page, and comments on an element or a board at any point of a
  flow. Comments come back as one message in the terminal (C1 `canvas.send`), each with the
  board, the element, the knobs chosen and the steps taken before it.
- When the file changes, the viewer applies the difference between the previous and the new text
  of each board to the live page, so a flow in progress keeps its place; a board whose `<script>`
  changed starts over. A board the file no longer has goes away.

#### Design folder (4.5.0)

A design that grows, or that is kept, is a folder of ordinary pages: one file a screen, so a read,
an edit and a diff touch one screen.

```
design/checkout/           <- the design: one canvas
  README.md                <- the request, what was decided, what is open (for the next session; not shown)
  kit.css
  01-cart.html             <- a page = a board
  02-payment.html
  errors/                  <- a subfolder = a section: a named row of boards
    01-declined.html
```

```html
<!doctype html>
<html data-w="390" data-h="844" data-knob-theme="light|dark">
<title>Cart</title>
<link rel="stylesheet" href="kit.css">
<body> … <a href="02-payment.html">Continue</a> … <script>…</script>
```

| Part | Rule |
|---|---|
| page | every `.html`/`.htm` file directly in the folder, and directly in one of its subfolders; a name starting with `.` or `_` is skipped; up to 24, the rest left out with a note |
| order | pages of the folder by file name, then each section by folder name, its pages by file name (plain character order: prefix `01-`, `02-`) |
| board id | the page's `file`: its path relative to the folder |
| title | the page's `<title>`; default the file name without extension and without a leading `NN-`. A section's title is its folder name without a leading `NN-` |
| `<html data-w data-h>` | as a board's; `data-x`/`data-y` are not read: sections are rows |
| `<html data-knob-<name>="a\|b">` | as a board's. The same name on two or more pages is one control for those pages, with the options of the first page that declares it; up to 6 such controls, the rest left out and listed |
| `<a href="<page>">` | a relative link to another page of the design moves the operator's view there; any other navigation is dropped |

- A page is a whole document and opens by itself in any browser, links included. In the canvas it
  runs in the same cage as a board, with the same limits.
- Pages and stylesheets together: up to 1 MB.

#### Stylesheets by link (4.5.0)

- `<link rel="stylesheet" href="<relative path>.css">` in a page, or outside the boards of a
  design file, is read by the daemon and applied where the link stands, as a browser applies it:
  a design uses the project's own CSS, or one shared file, without repeating it per screen.
- `href` is relative to the file that holds the link. The target must be a `.css` file inside the
  design's folder or inside the session's `cwd` (symbolic links resolved), up to 256 KB; up to 8
  per design. One that fails is left out and named in `notes`; the boards draw without it.
- A design and its stylesheets together: up to 1 MB, for a file as for a folder; past it the
  design is refused as too large.
- The cage has no network: `@import` and `url()` inside a stylesheet load nothing. `data:` works.
- A draft outside the `cwd` can link only into its own folder or into the `cwd`.

### `ui_panel_remove`

```ts
input: { panel_id: slug } → { ok: true }
```

### `ui_status` — session goal line (fleet sidebar)

```ts
input: { goal: string(<=120) } → { ok: true }
```

### `ui_glossary` — what a label stands for, read on hover in the terminal (4.6.0, F49)

```ts
input:  { terms: { term: string(2..60), meaning: string(1..240) }[] }   // 1 to 12 terms
result: { ok: true, known: number }    // terms the session holds after the merge
```

The operator reads many sessions and comes back to each one cold. A label the conversation
coined ("gap 1", "P2 to P4", "the first level", "task 123213") is short to write and opaque to
read. The session declares what each one stands for; the viewer marks the label wherever the
terminal shows it and shows the meaning while the pointer rests on it. No panel is drawn.

- Both strings are normalized before anything else: trimmed, and every run of whitespace or
  control characters becomes one space. A `term` under 2 characters after that is refused,
  naming it; a string over its limit is refused, naming the limit.
- Merge, per session, by `term` compared without case. A term declared again takes the new
  `meaning` and spelling and keeps its place.
- At most 100 terms per session. Past that, the term declared or redeclared longest ago leaves.
- There is no removal: a label that changed meaning is declared again.
- Kept with the session (C5): it survives a daemon restart and leaves with the session.
- A call that changes nothing (same terms, same meanings) answers `ok` and sends no C1 message.
- `meaning` is shown as text, never as markdown or HTML.

The description tells the model:

- what to declare: a label when the answer coins it, and one a later answer uses that is not
  declared yet — the items of a numbered list the text cites by number, an option or phase, a
  shorthand, the id of a task, ticket or pull request;
- that the list being in the same answer is no reason to skip: the next answer cites the label
  with the list out of sight;
- what not to: a word a dictionary or the code explains (a file, a function, a library), and a
  label the same sentence already explains;
- `term` exactly as the answer writes it; one entry per label, so "P2 to P4" is three entries;
- that the terminal matches the text literally, so a label is cited the way it was declared
  ("item 3 and item 4", not "items 3 and 4");
- `meaning` in the language of the conversation, readable by someone who forgot the conversation;
- to call it as the last tool call before the answer that first uses the labels, and to declare
  a label once: again only when its meaning changed.

### `ui_feedback` — report a gap in augdeck itself (F24)

```ts
input:  { kind: "missing_component"|"component_limitation"|"tool_friction"|"suggestion"|"bug",
          summary: string(<=200), details_md?: string(<=2000), wanted_shape?: object,
          open?: boolean }             // the operator asked for this report in this turn
result: { ok: true, id: string,         // deterministic id = sha256(kind + normalized summary)
          opening?: true }              // a viewer was told to open the prefilled issue
```

The model is the first to feel a vocabulary gap, and without a channel it contorts itself in silence.
It writes only the semantic part: `origin` (host/os/versions/contracts/`cwdHash`/sid) is enriched on the
server at zero token cost, **with no absolute path and no transcript content**. `details_md`
goes through secret redaction before it is stored, and the tool's description instructs
*describe, don't paste*. Idempotent by `id` within the session.

A report leaves the machine only when the operator opens it as a prefilled GitHub issue and
submits it (F35). The description says so, and asks for a text that names no project, path,
person or customer. The public text never carries `host`, `repoBasename`, `cwdHash`, `sid` or
`claudeSessionId`.

`open: true` is for a report the operator asked for ("report this", "open an issue"). The report
is stored as any other, and the daemon also sends C1 `feedback.open`: the focused viewer opens
the prefilled issue in the system browser, with no click in AugDeck. The operator still reads
and submits the form on GitHub.

- A repeat of an id already filed opens it again; the stored report and its status do not change.
- `feedback.issues: false` in the config: `open` is ignored and `opening` is absent.
- `opening: true` says the message was sent, not that a browser opened.
- The description tells the model to set `open` only on the operator's request, and never to
  file the issue another way (`gh`, a file in the working folder).

## Rules

1. Every error result is `isError: true` with an actionable 1-line message; never throw.
2. Tools are idempotent by `panel_id`; repeated calls do not duplicate UI.
3. The daemon persists panels per C5 (from F12 on; before that, memory).
4. Names, schemas and semantics above are immutable without a bump of this contract.

## Changelog

- 4.6.0 — `ui_glossary` (F49): the session declares what the labels it coined stand for, and the
  viewer shows a meaning on hover in the terminal (C1 3.7.0). The WHEN TO USE list gains its
  line. A tool and not a link in the answer's text: the meaning would travel in the URL, into
  the transcript, the clipboard and every later turn's context. MINOR: a new tool.

- 4.5.0 — a design can be a folder of pages, one file a board, subfolders as sections (F46), and
  a design links stylesheets the daemon reads. `Content["canvas"]` gains `pages`, `styles` and
  `notes`. The WHEN TO USE line names both forms.

- 4.4.0 — `ui_canvas_open` and the design file (F46): boards the operator pans, uses as pages and
  comments on, read from a file the model edits with its own tools. Kind `canvas` on the wire,
  written by the daemon alone. One more WHEN TO USE line in the instructions.

- 4.3.0 — The frame of an `html` and of an `app` panel also answers to `cockpit`, the runtime's
  name before the rename: the global, and the `cockpit:init` event of an `html` panel. Panels
  stored before it failed with "cockpit is not defined". New panels use `augdeck`.

- 4.3.0 — `ui_feedback` gains `open` and its result `opening`. Asked for an issue, a session
  filed the report and left it in the status line, and the operator had to ask a second time to
  reach GitHub. With `open` the prefilled issue opens in the browser at once (C1 3.3.0).

- 4.2.0 — diff content gains `comments`, the agent's findings on lines, and the daemon-only
  `review` (F39). The instructions say how to review a change.

- 4.1.0 — diff content gains optional per-file fields (`oldPath`, `status`, `additions`,
  `deletions`, `generated`, `binary`, `omitted`) and the daemon-only `source` (F37). The panel
  id `augdeck-diff` is reserved. The instructions stop saying git changes are rendered
  ambiently (that surface left in C6 2.0.0) and say when a diff panel is worth sending.
  The `app` runtime forwards `esc` to the window (C6 4.1.0, F38): the embedded runtime is
  20,635 bytes (shim 4,164), still under the 24 KB cap.

- 4.0.0 — **pre-publication cut.** Panel actions leave (F20): the `actions` field of
  `ui_panel_upsert`, the `Action` shape, the `action` item of `stack`, and the instructions line
  that told the model when to add a button. Reason: a `target:"shell"` button ran a command outside
  Claude Code's permission system, which the security review flagged, and the product does not need
  that surface; `target:"claude"` went with the shape. **What stays**: kind `stack` with text,
  hint, divider and the embedded typed kinds, and the live panel's `augdeck.action` with
  `on_action` — a different path (C1 `panel.action`) that writes one line into the composer only
  when the panel declared it. `ui_layout_suggest` leaves with named layouts (F18), and with it the
  `layoutSuggest` key of `config.json`: asking the screen to switch to a layout by name is surface
  the product does not need, and the window's own arrangement (C6) never depended on it. The
  `instructions` never named the tool, so their text is unchanged. MAJOR because a field, a shape,
  a component and a tool are removed; an older model that still sends `actions` has the field
  ignored, a `stack` with an `action` item is refused with a validation error it can correct, and
  a call to `ui_layout_suggest` is answered as an unknown tool. A `layoutSuggest` key left in
  `config.json` is read by nothing.

- 3.2.1 — `ui_feedback`, wording only: a report now reaches the project as a GitHub issue the
  operator reviews and submits (F35), so the description tells the model its text may become
  public. Input, result and id are unchanged.

- 3.2.0 — the embedded runtime goes to **20.174 bytes** (preact 11.346 + hooks 3.761 + htm 1.364 +
  shim 3.703), measured and pinned by a test via `RUNTIME_PARTS`. The breakdown cited in 2.2.0 was
  wrong by 74 bytes between preact and shim — right total, wrong attribution; corrected above.
  The live panel can now be **built by iteration**: preact hooks for state
  of looking (open section, filter) that should not cost a round trip through the model; reserved key
  `state.pending` to separate "fetching" from "does not exist", since `null` in a patch means
  remove; the "shape first, content later" rule; and `on_action` delivering the operator's click
  to the model by prefill/submit, with default `off` because the terminal is theirs. Origin: the
  operator wanting drill-down ("see sample") and a panel that gets enriched while the work runs.

- 3.1.0 — the `instructions` now cite `ui_app_upsert`. 3.0.0 moved the door claiming that
  "the description is always in context, the skill is not" and left out precisely the strongest
  surface: the instructions are read before any tool. Without this the feature fixed half
  of the problem it had itself diagnosed.

- 3.0.0 — the live panel gets tools of its own: **`ui_app_upsert`** and **`ui_app_state`** (formerly
  `ui_panel_state`), and `app` **leaves the enum** of `ui_panel_upsert`, which now points to them.
  MAJOR because it removes an accepted value and renames a tool — both were born in 2.2.0, two days earlier, and
  nothing outside this repo consumes them. Reason, observed by the operator: as an enum value the capability
  was invisible, and the model delivered a table and text. A tool description is always in context;
  a skill is not. **The `kind` `"app"` stays on the wire** — the door changes, not the panel.

- 2.2.0 — kind `app` and tool `ui_panel_state`. A panel stops being markup resent whole and becomes
  view + state: the view goes once, the state goes in patches. Preact + htm injected by the host
  (15.410 bytes: preact.min.umd 11.346 + htm.umd 1.364 + shim 2.700) because a template literal does not
  need compilation — React would require JSX, JSX would require a transform and a transform would require
  `unsafe-eval` in the CSP. `html` stays for one-shot markup.

- 2.1.0 — `placement_hint` loses `"bottom"` (C6 2.0.0). An unknown hint still falls back to
  `context`, so an old model does not break.

- 2.0.0 — **`ui_ask` removed**, and with it the `ask` mode of `ui_layout_suggest`: without a chip there is no
  way to ask for consent on the spot, so the modes become `off | auto` (default `off`) and
  consent becomes a one-time choice in the config. `ui_ask` removed, together with `Ask` and the taskbar chip. The model asks in the
  session itself, as it would without augdeck: the question already shows up in the terminal the operator
  is reading, and intercepting it cost a tool, a table, four protocol messages and a whole
  skill to move the question a few centimeters on the screen. MAJOR because it removes a tool,
  messages and a field of `hello`.

- 1.5.0 — kind `other` (free JSON ≤32KB + generic renderer) and `actions[]` no longer
  gated (F20 delivered). `other` exists to be measured, not to be used: each panel of it is
  a request for a new kind with evidence attached, and the 32KB limit is where a panel becomes a file.

- 1.4.0 — tool `ui_feedback` (F24). The component vocabulary should evolve through real use, and
  whoever hits the gap first is the model.

- 1.3.0 — `Component` accepts embedded typed kinds (`progress`, `table`, `tasklist`,
  `mermaid`), formalizing the freedom ladder: compose > redraw. A cheap amendment because
  F20 has not been implemented yet; nothing already delivered changes.

- 1.2.0 — kind `progress`. Quantitative progress is **data**, not drawing: the model sends
  `{current, total}` and the UI owns the bar and the transition. Before, the model improvised an ASCII
  bar in markdown — it worked, but cost ~4x more tokens per update, did not animate, and the
  collapsed rail had no way to derive "12/20" from prose. Absent `total` = indeterminate
  (the UI pulses instead of pretending to know the fraction). Origin: live test in
  `docs/notes/live-test-fib.md`.

- 1.1.0 — kind `stack` (text/hint/divider/action), `actions?` on any panel, shape `Action`
  (targets `claude`/`shell`) and 2 lines in the instructions. All gated on F20 (phase 4): until then,
  `stack` and `actions` respond `isError "not yet enabled"`. Origin: proposal P01.
- 1.0.3 — `content` now exposes in the JSON Schema the union of the real shapes per kind, with an example
  per arm (before: `string | record` behind a hint in prose). No change of wire shape or
  of semantics; the kind↔content pairing is still validated in the handler.
- 1.0.2 — the tools' real namespace in the client (`mcp__plugin_augdeck_augdeck__*`).
- 1.0.1 — explicit mapping `expired` (C1/C5) ⇄ `timeout` (`ui_ask` result).
- 1.0.0 — initial.
