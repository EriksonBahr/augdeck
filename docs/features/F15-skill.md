# F15 — Plugin skill (teaching Claude to use augdeck with restraint)

Phase: 2 (draft) and 4 (refinement with real use) · Depends on: F08 · Parallel with: F07, F09, F10
Contracts: C3 (tools and instructions) · Ownership: `plugin/skills/**` (family: `augdeck`, `augdeck-panels`, `augdeck-ask`, `augdeck-feedback`)

## Goal

The product's risk no. 1 is Claude turning into a dashboard mime (a panel for everything) or the opposite (never using it). The skill encodes the taste: when to use, when NOT to use, with examples.

## Spec

- **A family of skills, not a god-skill** (operator preference): core `augdeck` (≤40
  lines: mental model, loading deferred tools, restraint rule, pointers) + siblings
  `augdeck-panels`, `augdeck-ask`, `augdeck-feedback`. Zero duplication: each fact has one owner.
  **Warning**: `": "` inside the `description` breaks the YAML scalar and Claude Code **silently discards the
  whole frontmatter** — the skill loads without `name`/`description` and never fires.
  Always run `claude plugin validate ./plugin --strict`.
- `plugin/skills/augdeck/SKILL.md` — frontmatter (`name: augdeck`, `description` with triggers: decisions, multi-step tasks, architecture explanations, milestones) + body in English covering:
  1. **Mental model**: the operator runs several sessions; the taskbar/panels are their bandwidth. UI serves the operator, it does not decorate the answer.
  2. **ui_ask**: ask EARLY at a real fork (approach A/B, destructive step, ambiguous requirement); 2–4 concrete, actionable options (never a vague "yes/no" when real alternatives can be offered); `context_md` with the minimum to decide without opening the terminal; do NOT ask what it can decide on its own nor duplicate the harness's permission flow.
  3. **Panels**: multi-step task → ONE `tasks` panel (tasklist) updated at every transition, never a new one per step; flow/architecture explanation → `mermaid`; summary of a change made → `markdown` or `diff`; **git is augdeck's ambient — never create a git panel**; max ~3 live panels; update > create; remove obsolete panels.
  4. **ui_status**: 1 goal line at the start of the work and at each milestone.
  5. **Anti-patterns with examples** (good/bad few-shot, 3 short pairs): trivial answer with a panel (bad); ask for a confirmation the permission already covers (bad); updated tasklist + short status (good).
- Align (without duplicating) with C3's `instructions` — the skill goes deeper, the instructions trigger.
- **Refinement (phase 4)**: run the 3 validation scenarios, adjust wording based on observed behavior, propose instruction adjustments to the orchestrator (bump C3 if needed).

## Validation scenarios (acceptance — behavior observed in a real session)

1. "Refactor X across 5 files" → creates `tasks` at the start, updates it along the way, `ui_status` at the start/end; ZERO extra panels.
2. "How does the auth flow work?" → mermaid panel + answer in the terminal; no tasklist, no ask.
3. "Migrate the build to Y" (with a real decision midway) → `ui_ask` with 2–3 concrete options + useful context_md BEFORE executing the irreversible part.
4. Trivial question ("which file defines Z?") → no UI tool called.
