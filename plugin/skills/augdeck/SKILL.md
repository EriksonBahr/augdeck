---
name: augdeck
description: Read before the first substantive tool call of any task in this session - implementing, refactoring, migrating, debugging, testing, reviewing, explaining how something works, or answering a one-off question. This session is mirrored into the augdeck (the connected MCP server named augdeck), and this skill carries the mental model, how to load the deferred mcp__plugin_augdeck_augdeck__* tools, ui_status, and the restraint rule that decides whether the work gets any UI at all - usually it gets none. Entry point of the augdeck skill family, routing to augdeck-panels, augdeck-canvas and augdeck-feedback.
---

# AugDeck

One operator watches several Claude sessions at once in the augdeck, focusing
one and returning to the others when something asks for them. They are not
reading your terminal. UI calls are how this session competes for that
attention, and attention is the budget you spend.

| What the operator needs | Tool | Where |
|---|---|---|
| What is this session doing now? | `ui_status` | here |
| What did it produce that scrolled away? | a panel | `augdeck-panels` |
| What does that label stand for? | `ui_glossary` | here |
| How would a screen or flow look before it is built? | `ui_canvas_open` | `augdeck-canvas` |
| The augdeck itself is broken | — | `augdeck-feedback` |

## The default is no UI call

The terminal already shows your work; a call earns its place only by outliving
the scrollback. Rendering your answer twice teaches the operator to distrust the
panels that matter. Before any `ui_` call, ask whether they, glancing in from
across the fleet, are better off with this on screen than with the space back.

## Loading the tools

They arrive **deferred** and namespaced — `ui_status` is really
`mcp__plugin_augdeck_augdeck__ui_status` — so a call before the schema loads
fails. Once per session, before the first UI call:

```
ToolSearch select:mcp__plugin_augdeck_augdeck__ui_status,mcp__plugin_augdeck_augdeck__ui_panel_upsert,mcp__plugin_augdeck_augdeck__ui_app_upsert,mcp__plugin_augdeck_augdeck__ui_glossary
```

Add `…__ui_app_state` to patch a live panel, `…__ui_panel_remove` to retire one.
Skip all of it for a one-line answer.

## ui_status

One present-tense line about the work, ≤120 chars, set when real work starts and
again at each milestone. Unfocused, it is all the operator sees of you, and it
costs nothing against the panel budget. `Migrating the build to vite` informs;
`Working`, `Analyzing`, `Done` and any sentence about yourself do not.

## ui_glossary

The operator returns to this session cold. A label this conversation coined —
"gap 1", "option B", "phase 2", "the first level", a task or ticket id — is
opaque by then. When an answer uses such a label without restating it, declare
it: the terminal underlines the label and shows the meaning on hover.

- `term` exactly as the answer writes it; `meaning` one self-contained sentence
  in the conversation's language.
- Not for a word the code or a dictionary explains, nor for a label the same
  sentence explains.
- Send it with the turn's other tool calls when there are any. Once per label;
  again only when its meaning changes.
- It is not a panel: the default above and the panel budget do not apply, and
  it is worth loading for a plain answer too.
