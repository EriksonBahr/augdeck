# F49 — Terminal glossary

Phase: 7 (product polish) · Effort: M · Depends on: F05 (terminal), F08 (MCP server)
Contracts: C1 3.7.0 (`hello.glossaries`, `glossary.set`), C3 4.6.0 (`ui_glossary`), C5 3.1.0 (`glossary.json`)
Ownership: `packages/daemon/src/glossary/`, `packages/ui/src/glossary/`, the `ui_glossary` tool in
`packages/daemon/src/mcp/tools.ts`, the glossary slice of `packages/ui/src/state/store.ts`, the
`ui_glossary` section of `plugin/skills/augdeck/SKILL.md`, their tests

## Goal

- The operator reads many sessions and returns to each one cold. An answer that says "gap 1",
  "P2 to P4" or "the first level" is short and, by then, opaque.
- The session declares what each label stands for. The terminal marks the label with a dotted
  underline wherever it shows, and the meaning appears while the pointer rests on it.

## Session side

| Point | Rule |
|---|---|
| Tool | `ui_glossary` (C3): 1 to 12 terms a call, merged per session, 100 kept |
| Prompt | one line in the server `instructions` (C3) and a section in the `augdeck` skill; the tool is in the skill's `ToolSearch` line |
| When | an answer uses a label the conversation coined without restating it |
| Not a panel | the skill says so: the restraint rule and the panel budget do not apply |
| Cost | sent with the turn's other tool calls when there are any; alone it is one more round trip |

## Daemon

| Point | Rule |
|---|---|
| Module | `glossary/`: `attachGlossary(ctx)` started by `server.ts`, `currentGlossary()` reached by `mcp/tools.ts`, as `feedback/` is |
| Surface | `declare(sid, terms)` → `{ ok: true, known }` or `{ ok: false, error }`; nothing else is public |
| Merge | pure, apart from the file and the bus: normalize, merge by term without case, cap at 100 by oldest declaration (C3) |
| Wire | `glossary.set` with the whole list after a merge that changed something; `hello.glossaries` from a `glossaries` snapshot provider: every session that holds a term, archived ones included, so a restore shows its marks |
| Storage | `sessions/<sid>/glossary.json` (C5), written on each change, read at start for the sessions the registry holds |
| Session gone | `registry.onRemoved` forgets its terms; the file leaves with the directory |
| Unknown session | the tool's usual `isError` (C3 "Call without a valid header") |

## Viewer

| Point | Rule |
|---|---|
| Module | `glossary/`: pure matching (`match.ts`) apart from the xterm attachment and the tooltip; one call from `terminal/session.ts` mounts it and returns its dispose |
| Store | terms per session, from `hello.glossaries` and `glossary.set`; dropped on `session.removed`; keyed as the store keys sessions (F25) |
| Mark | a dotted underline under every occurrence in the visible rows; the text's own colour and weight stay |
| Match | without case; a whole label: the character before and after is not a letter or a digit (Unicode); on overlap the longest term wins |
| Across rows | a label continues over a soft wrap, and over a row break the TUI made: the row's end and the next row's leading spaces read as one space. Each part is marked, and both open the same meaning |
| Columns | from the buffer's cells, so a wide character before the label does not shift the mark |
| Hover | the pointer resting 150 ms on a mark shows the meaning; it leaves when the pointer leaves the mark, on a scroll that moves the view, on a key, and when the row changes. None opens while a mouse button is down, so it never covers a selection being dragged |
| Tooltip | the term as declared and its meaning, as text; at most 360 px wide; above the row, below when there is no room; inside the window; `role="tooltip"`; never takes the focus or a pointer event |
| Terminal untouched | selection, click, wheel, web links and search behave as without marks: a mark takes no pointer event |
| Theme | tokens only (F42): no raw colour, no text under 11 px, 4.5:1 |

## Cost

- Only the mounted terminal looks for terms, only in its visible rows, at most once per animation
  frame, and only rows a render reported as changed, a scroll moved or a new list touched.
- A session without terms registers nothing on the terminal and scans nothing; one store
  subscription per open terminal stays.
- The marks are a layer of the feature's own over the terminal's screen, placed in percentages of
  it, so nothing is measured. Not xterm decorations: xterm 6.0.0 hides a decoration on the
  alternate buffer, and adding or removing one refreshes every row.
- Public xterm API and the terminal's own element only. No reach into `_core`.

## Limits

- A label declared again shows its latest meaning on every occurrence, old ones included.
- Hover only: no key reaches a meaning.
- A label the TUI breaks in the middle of a word is not marked there.
- The row-break rule can join text that is not one label: a row ending in "gap" before a list
  item "1." is marked as "gap 1". A blank row always ends a label.
- A quote bar or a table border at the start of a row keeps a label from continuing onto it.
- Only visible rows are read: a label cut by the top or bottom edge has no mark until it
  scrolls into view.
- A common word declared as a term is marked everywhere it shows; the prompt asks for coined
  labels and nothing enforces it.
- The model decides when to declare. A label nobody declared has no mark, and nothing else changes.

## Acceptance

1. `packages/daemon/test/glossary.test.ts`: normalization, the refusals and their messages, merge
   without case, the cap, a call that changes nothing sends nothing, `glossary.set` and
   `hello.glossaries` on the wire, the file written and read back by a new daemon on the same home,
   a file that does not parse, a removed session.
2. `packages/daemon/test/mcp.test.ts`: `ui_glossary` listed with its schema and description, a
   call without a session header, the instructions verbatim and under 2 KB.
3. `packages/shared` fixtures: `glossary.set.json`, `hello.json` with `glossaries`, an invalid one.
4. `packages/ui/test/glossary/match.test.ts`: case, word boundaries with accents and digits,
   longest wins, soft wrap, a TUI row break, a wide character before the label, no terms.
5. `packages/ui/test/glossary/attach.test.tsx`: marks follow the list and the rows, the tooltip's
   text, when it leaves, dispose leaves nothing behind, a session without terms registers nothing.
6. `e2e/features/terminal-glossary.feature` (`@glossary`): a session told to call `ui_glossary`
   with exact arguments; the label is on screen in the prompt's own echo, so nothing depends on
   what the model writes. The terminal shows a mark and the hover shows the meaning; after a
   daemon restart the mark is back with no new declaration. Runs on xterm's DOM renderer.
7. Human check: the underline and the tooltip on the WebGL renderer in the desktop app, and that
   selecting text across a mark works. Headless Chromium draws the WebGL terminal blank, so no
   screenshot proves the first.

## Traps

- Claude Code's TUI wraps prose itself with real line breaks: `isWrapped` is false on most rows
  of an answer, so matching only soft wraps misses every label a line break splits.
- The TUI repaints its last rows many times a second while it works. A scan per render of the
  whole viewport is the cost this feature must not have.
- The tools arrive deferred: a session that never loaded `ui_glossary` cannot call it, which is
  why the skill's `ToolSearch` line carries it.
