---
name: augdeck-panels
description: Use before any ui_panel_upsert, ui_app_upsert, ui_app_state or ui_panel_remove call, and whenever the work itself calls for one - multi-step jobs (3+ files or 3+ steps) that need a task list kept current, explaining a flow or architecture that wants a diagram, landing a substantial change worth a summary to review later, showing a change that is not the working tree (a pull request, a commit range) as a diff, reviewing a change (findings as comments on its diff panel), or running a countable loop (files migrated, rows fixed, iterations run) that should report progress. Picks the panel kind, holds the live-panel budget, names the panels never to build, sets the progress cadence, and gives the ladder from typed kinds to stack to html to the live panel.
---

# AugDeck panels

A panel is for what the terminal scrolls away from. Budget ~3 live panels; most
sessions want one or zero. **Update beats create**: reuse the `panel_id` you
already used, and `ui_panel_remove` one that stopped being true.

## Which kind pays for its place

**`tasklist`, `panel_id: "tasks"`** — multi-step work, at a concrete bar: 3+
files to change or 3+ distinct steps. Open it before the first edit with every
step you already know as `todo`, then flip `doing`/`done`/`blocked` every few
steps — not once per file. One `tasks` for the whole job: never a panel per
step, never a `tasks-2`. Put the reason in `note` when a task goes `blocked`.

**`mermaid`** — explaining a flow, an architecture, a state machine. The diagram
is the explanation, and the prose then points at it instead of repeating it.
Send raw mermaid, no code fence.

**`markdown`** — one summary when a substantial change lands and the operator
will want to review it later.

**`diff`** — a change that is not the working tree (a pull request, a commit
range), or when asked: one `panel_id` per change (`pr-42`, never a reused
`diff`). The operator opens the working tree's diff themselves, and its panel
id `augdeck-diff` is refused. Per file only `path` and `unified` are needed;
`status`, `additions`, `deletions`, `oldPath`, `generated`, `binary` and
`omitted` are optional.

**Reviewing a change** — one `diff` panel per change, your findings as
`comments` on its lines, the same `panel_id` updated as you go:

```
ui_panel_upsert(panel_id: "pr-42", kind: "diff",
                content: {files: [...], comments: [
                  {id: "null-total", path: "src/cart.ts", line: 14,
                   severity: "bug", body: "total is undefined on an empty cart"}]})
```

- Send the whole `comments` list on every update; an `id` you keep is the same
  comment, so give each finding a stable id, not its index.
- `side: "old"` puts a comment on a removed line; the default is the new side.
- Never send `review`: it holds the operator's own comments and is refused.
- The operator dismisses some, adds their own and sends them all back to you
  as one message in this terminal. Then ask whether to fix them in the code or
  post them as review comments, and do that.

**`table`** — a comparison or a result set that is genuinely tabular.

**`progress`** — a loop with a countable unit; see below.

Never build: a git panel (status, branch, working-tree diff — the operator
opens the working tree's diff themselves, and yours would be a stale copy); a
panel restating the message you just wrote; a panel for one file read, a
one-line answer or a search hit; a `notes`/`log` panel beside `tasks` — fold it
in.

## progress: send numbers, do not draw

```
ui_panel_upsert(panel_id: "backfill", kind: "progress",
                content: {label: "Fixing rows", current: 12, total: 20,
                          unit: "rows", latest: "row 12 ok"})
```

Update on a cadence the operator can read — every few units — not every
iteration. Omit `total` when you genuinely do not know it and the bar pulses
instead of inventing a fraction; set `state: "done"` or `"failed"` when the loop
ends. Drawing the bar yourself in markdown (`[####----] 12/20`) costs several
times the tokens per update, cannot animate, and leaves a collapsed dock unable
to read `12/20` out of a sentence — the typed kind puts that count on the rail
for free.

## The ladder of freedom

Climb a rung only when the one below cannot express the thing at all — never
because a rung up would look nicer.

1. **A typed kind, as-is.** The default, and where you should almost always
   stop. The augdeck owns the drawing, so the animation, the collapsed-rail
   badge and the accessibility come free, and an update costs a few numbers.
2. **A `stack`**, when the point needs narrative *around* a typed block:
   `{type:"text"}` and `{type:"hint"}` beside an embedded
   `progress`/`table`/`tasklist`/`mermaid`, which stays typed. That is the whole
   reason to compose instead of redraw.
3. **`html`**, only when the visual *is* the information and no combination of
   kinds carries it — a spatial layout, a custom chart, a diagram no `mermaid`
   grammar expresses. Markup goes whole, every time.
4. **`ui_app_upsert`**, when that visual also has to *change* — a view that
   re-renders from state you patch, or that needs a control the operator
   clicks. Its own tool, not a kind. See below.

Redrawing a typed block as markup art is a regression, not an upgrade: the
rung-1 kinds keep the badge, the animation and the accessibility that rungs 3
and 4 make you rebuild by hand. The operator can revoke rungs 3 and 4 together
(`panels.html` in `config.json`), and then both answer
`isError "not yet enabled"`.

## The live panel: the view goes once, the state goes as a patch

```
ui_app_upsert(panel_id: "mig", title: "Migration",
  view: "augdeck.view(s => html`<p>${s.done}/${s.total} — ${s.file}</p>`)",
  state: {done: 0, total: 40, file: ""})
ui_app_state(panel_id: "mig", patch: {done: 12, file: "auth.ts"})
```

That second call is the whole point: it costs tens of bytes, so the panel stays
true instead of rotting because updating it was expensive. Re-sending the panel
with `ui_app_upsert` rebuilds the document and throws away what the view held.

`patch` is a **shallow** merge — a top-level key replaces, `null` removes,
absent stays. Nested objects and arrays are replaced whole: to change one item
of a list, send the list.

Inside the view the host injects, before your script runs:

```
html`...`                          // htm template literal — no JSX, nothing to compile
augdeck.view(state => vnode)       // your render, called on every state change
augdeck.state                      // current state
augdeck.action(name, payload)      // talk back; arrives as a panel action
useState useEffect useMemo useRef  // preact hooks — inside a component only
```

There is **no `eval`** and no network: the CSP allows inline script and forbids
`unsafe-eval`, which is exactly why the view arrives as script and the update
arrives as data. Write the view to tolerate state it does not know — a patch can
carry a new field before a new view does — and keep it small: 64KB for the view,
32KB for the state.

The frame is as wide as its dock, often narrow, and as tall as your content.
Lay out from the width, in CSS (`max-width`, `flex-wrap`, `aspect-ratio`). Never
size from `100vh` or the frame's height, and never rescale in a `ResizeObserver`:
a layout that reacts to its own height does not settle.

Reach for `ui_app_upsert` over `html` when the thing changes, and for `progress`
or `tasklist` over both when a typed kind already says it.

### Two kinds of state

The **work** (the data) lives in `augdeck.state` and arrives by `ui_app_state`.
The **look** (section open, tab picked, filter typed) lives in a hook and answers
the click — opening a section is not worth a round trip through you. The function
you hand `augdeck.view` is not a component, so a hook there throws; put it in one
and mount it:

```
"function Row(p) { var open = useState(false);" +
"  return html`<li><button onClick=${() => open[1](!open[0])}>${p.path}</button>" +
"    ${open[0] ? html`<pre>${p.body}</pre>` : null}</li>`; }" +
"augdeck.view(s => html`<ul>${s.files.map(f => html`<${Row} ...${f} />`)}</ul>`)"
```

### Shape first, content by iteration

Send the panel as soon as you know its **shape**, with the little you already
have, and fill it in with `ui_app_state` while the work runs — not assembled at
the end. `pending` is the reserved key for the paths still in flight, and it is
what separates "still fetching" from "does not exist":

```
ui_app_upsert(panel_id: "audit", …, state: {pending: ["stats", "tree"], files: []})
ui_app_state(panel_id: "audit", patch: {stats: {n: 12}, pending: ["tree"]})
```

Your view draws the skeleton for a path in `pending`; the host never reads it.
`null` cannot do this job — in a patch it removes the key. Patch a few fields at
a time, the same cadence as `progress`.

### When the click should reach you: `on_action`

`ui_app_upsert(…, on_action: "off" | "prefill" | "ask")`, default `off`.

- `off` — the click only redraws the panel. Almost always right.
- `prefill` — one line lands in the operator's composer; they press Enter.
- `ask` — the line is submitted and your turn starts. Only for a button whose
  click *is* the request, like a "show me that sample" you drew yourself.

What arrives is a short line naming the panel, the action and a digest of the
payload — never the payload itself. That line is typed where the operator types,
so declare `prefill` or `ask` only for a button you meant as a question.

## When nothing fits: `other`

`{kind:"other", content:{label, data}}` renders any JSON generically, and is the
last resort — reach for it only after rung 1 and rung 2 both fail to express the
thing. It is deliberately plainer than a typed kind, and every use files an
automatic request for the kind you actually needed, carrying the **shape** of
your data (keys and types, never values). So: use it when you need it, name the
`label` well, and expect the real kind to show up later. `data` must serialise
to at most 32KB — past that it is a file, not a panel.
