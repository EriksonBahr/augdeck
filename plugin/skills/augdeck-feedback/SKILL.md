---
name: augdeck-feedback
description: Use when the augdeck itself is the problem - no panel kind expresses what you need, the right kind cannot carry the case, a ui_ tool is awkward or returns something confusing, the augdeck renders something wrong or stale, or the operator says "report this", "open an issue", "file an issue", "create an issue about AugDeck" or complains that the augdeck is broken. Covers ui_feedback - which of the five kinds to file, how to write summary, details_md and wanted_shape, open for a report the operator asked for, the one-report-per-issue-per-session rule, and when not to file at all.
---

# AugDeck feedback

You hit the gaps in this vocabulary before any human does — mid-task, while the
operator sees only the workaround you settled for. `ui_feedback` is the channel
for that. Reports pool across every machine running a augdeck, and **frequency
is what decides what gets built**, so a gap you never file is a gap nobody
prioritises.

## The rule

**Never contort in silence.** When no kind expresses what you need, use the
closest one *and* file a report carrying the shape you wanted. The operator
still gets their panel; the vocabulary still learns.

## The five kinds

| kind | file it when |
|---|---|
| `missing_component` | nothing in the vocabulary expresses the thing — carry `wanted_shape` |
| `component_limitation` | the right kind exists but cannot carry what this case needs |
| `tool_friction` | the call worked, and the shape of the API made it costly, ambiguous or easy to get wrong |
| `bug` | the augdeck did something wrong — bad render, stale panel, dropped update |
| `suggestion` | nothing is broken and something small would make it better |

## Writing one

- **`summary`** (≤200) names the gap, not the moment: `tasklist rows cannot carry
  a link or a duration`, not `I wanted to add a link`. It is hashed into the
  report `id`, which is how the same gap from three machines becomes one item
  instead of three anecdotes.
- **`details_md`** (≤2000) carries the case that produced it, what you tried, and
  what it cost the operator. **Describe, don't paste** — no code, no logs, no
  secrets. Secrets are redacted before the report leaves the machine, but that
  filter is a backstop, not a licence.
- **`wanted_shape`** is the JSON you wish you could have sent, keys and types,
  never values. It is the whole difference between a wish and a spec.
- Refining something you filed earlier, open `details_md` with
  `Supersedes <id>`. A reworded summary is a new `id`, and that line is all that
  keeps the lineage readable.

## When the operator asks for it

Asked in this turn to report something or to open an issue about the augdeck,
call `ui_feedback` with `open: true`. A result with `opening: true` means the
prefilled GitHub issue opens in their browser: tell them so, and that they
review and submit it there. Without `opening`, nothing opens: say so. Never set
`open` on a report you decided to file yourself, and never file the issue
another way: no `gh issue create`, no file in the working folder.

## Do not file

- **Twice for one issue in one session.** Re-filing the same `id` is idempotent
  and harmless, but a *reworded* second report is a new `id` and inflates the
  count that sets priority.
- **After a `kind: "other"` panel.** That already filed a `missing_component`
  automatically, carrying your data's shape. File by hand only if the shape
  misses the point, and say why.
- **Before trying rung 2.** A `stack` around a typed block covers most of "the
  kind is nearly right" (see `augdeck-panels`). Reach for the vocabulary you
  have before declaring it missing.
- **For your own mistake, or for a bug in the repo you are working in.** This
  channel is the augdeck, nothing else.

## What you do not write

`origin` is filled in server-side and costs you nothing — host, os, arch,
augdeck and claude versions, contract versions, repo basename, a hash of the
cwd, the session ids. No absolute path, no transcript, no export: the report
only *references* `claudeSessionId`, and sending anything from that session
stays the operator's decision. Write the semantic half and nothing else.

The call never blocks and never breaks your work. The report goes to the
operator, who reviews it and may publish it as a public GitHub issue. The tool
arrives deferred like the others — `mcp__plugin_augdeck_augdeck__ui_feedback`.

Bad, and worth nothing to anyone: `suggestion`, summary `panels could be
better`, no details, no shape. Good, from a deploy where every step had a CI run
behind it: `component_limitation`, summary `tasklist note is a plain string, so
a step cannot link to its CI run`, details naming what the operator had to do
instead (go back to the terminal and dig the URL out of prose), and
`wanted_shape: {tasklist: {tasks: [{id, title, status, link: {href, label},
duration_ms}]}}`.
