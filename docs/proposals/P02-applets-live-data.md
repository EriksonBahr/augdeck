# P02 — Applets: augdeck subprograms (live data, ambient TodoWrite, threshold escalation)

Status: proposal (author: architecture session; decision/numbering/contracts: orchestrator)
Affects: C2 (light), C4 (light), C5 (consents), C6 (rail behavior), new feature (suggested `F22-applets`; F21 is informally associated with the "turn timeline" idea in the coverage note — the orchestrator decides the numbering) · Depends on: F09, F10, F20 (consent+exec) · Blocks nothing in progress.

## Concept

An **applet** is a augdeck subprogram: a card/panel that lives beyond one conversation turn,
collects data on its own and escalates to the human by rule. Three parts, three execution contexts:

| Part | Where it runs | Language | Contract |
|---|---|---|---|
| **Declaration** (what, when, rules) | daemon (interprets) | JSON (zod) | `*.json` file |
| **Collection** (`collect.command`) | daemon, scheduled child process | **any executable** (bash, az cli, python, node…) | exit 0 + stdout (json/text) |
| **Render** | UI | native kinds (zero code) or HTML/JS bundle in a sandboxed iframe (F17) | JSON content or a self-contained `.html` file |

The augdeck core stays TS; collection is polyglot **on purpose** (unix philosophy: the applet is
JSON glue between contracts, not a new runtime).

## Who codes them and where they live (the lifecycle answer)

**Applets are files, not conversation state.** Authors: Claude in a session (writing the
file with the normal file tools — it already goes through permissions and PR review like
any code), the human, or the team (versioned in git).

- `<repo>/.augdeck/applets/*.json` — project scope (git, PR, shared with the team)
- `~/.augdeck/applets/*.json` — personal scope, all projects
- Precedence project > personal (same model as Claude Code's skills/settings)
- The DB (C5) only stores what is not code: consents, last collected value, schedule state

**Lifecycle:**

```
file created/edited (Claude or human)
  → daemon watcher validates (zod; invalid = error panel, never crash)
  → has collect.command? → consent chip on the taskbar, ONCE per sha256 of the command
     (command edited = hash changes = re-consent; consents in C5)
  → active: daemon schedules collection; panel appears COLLAPSED on the rail (C6 rule:
     nothing auto-expands; update pulses the badge)
  → collection: intervalS respected while there are `rules` (a threshold needs to collect without a viewer);
     no rules and no viewer → collection pauses (decision 14: zero invisible cost)
  → file deleted → schedule cancelled, panel disappears
  → daemon restart → reloads from the files + consents from the DB, resumes schedules
```

## Spec (draft — the orchestrator finalizes it in the contract)

```jsonc
// .augdeck/applets/azure-exceptions.json
{
  "applet": "azure-exceptions",              // slug = panel_id
  "title": "App Insights - exceptions/5min",
  "render": { "kind": "table" },             // native, OR { "kind": "html", "bundle": "./card.html" } (F17)
  "collect": {
    "command": "az monitor app-insights query --app $APP -o json --analytics-query \"exceptions | where timestamp > ago(5m) | count\"",
    "intervalS": 60, "timeoutS": 20, "parse": "json"
  },
  "rules": [                                  // v1: JSONPath + numeric comparator; NO eval
    { "when": "$.tables[0].rows[0][0] > 20",  "do": "needs_you", "message": "exceptions > 20/5min" },
    { "when": "$.tables[0].rows[0][0] > 100", "do": "prefill",
      "text": "exceptions spiked above 100/5min - investigate" }
  ],
  "actions": [ { "id": "portal", "label": "Open portal", "target": "shell",
                 "shell": { "command": "open https://portal.azure.com/..." } } ]   // F20's shape
}
```

Env expansion: only from the daemon's env (v1). Security identical to F20: exec bypasses
Claude Code's permissions → the gate is augdeck's (consent by hash), no exception.

`rules.do`: `needs_you` (chip on the taskbar with message) · `prefill` (text in the composer of the repo's
session — Claude only comes in when there is judgment) · future: `notify` (OS).

## Item 2 — ambient TodoWrite mirror (zero cost)

The native TodoWrite's `PostToolUse` carries the list in the payload. The daemon derives an ambient
panel from it — **zero tokens**, it shows up even when the skill does not fire (mitigates risk no. 1
in passing). Collision for the orchestrator to decide: the ambient panel uses `panel_id "todos"`,
separate from the `"tasks"` curated via `ui_panel_upsert`; if both exist, the curated one takes
visual precedence (the ambient one collapses). Touches: C2 (a row in the events table: PostToolUse
matcher TodoWrite), C4 (nothing), UI (reuses F10's tasklist renderer).

## Orchestrator's note — `collect` must be able to emit `progress` (C3 1.2.0)

The `progress` kind already exists and is typed (`{label?, current, total?, unit?, latest?, state?}`).
When this proposal becomes a feature, an applet's `collect` must be able to return **exactly
that shape** and the daemon do the upsert directly — a self-reporting job, **with no model in the loop** and
therefore at zero token cost. It is the natural fit: a script that knows how many records it has already
processed writes `{current, total}` to stdout; the panel and the rail badge come for free.
It counts as a first-class use case of `render.kind`, not as a later extension.

## Token economics (the why of the whole proposal)

Declaration: once, or zero if human-authored. Refresh: **zero, forever** (the daemon pays).
Escalation: tokens only when the rule fires and the human decides to involve the model. Anti-pattern to
forbid in the skill: the model re-upserting a panel in a loop to "keep it fresh".

## Suggested phasing

1. **Applet-lite** (JSON file + native kinds + shell collect + rules + consent): after F20
   (reuses exec/consent/actions). Effort M.
2. TodoWrite mirror: independent and small (S) — it can even come earlier.
3. Custom HTML cards (`render.bundle`): with/after F17, same sandbox and bridge.
