# F09 — Decision taskbar (fleet inbox)

> **Removed** (C6 5.0.0, C4 3.1.0): the bottom strip, its chips, `leader d` and "Focus decisions" are gone; `needs_you` stays on the tab, the fleet and the notification.

Phase: 2 · Depends on: F04, F08 · Parallel with: F07, F10, F15
Contracts: C1 (ask.*), C3 (semantics), C6 (leader+d) · Ownership: `packages/ui/src/taskbar/**`

## Goal

A fixed bottom strip with chips for pending questions from ALL sessions — the "who needs me right now?" answerable without switching context.

## Spec

- Source: pending `asks` from the store (F03) + permission mirror chips (sessions with `needsYou` containing `permission`/`elicitation` — data from F07; degrade gracefully if not there yet).
- Ask chip: the session's color/tag, question (trunc 80), buttons for the options (kind: primary=highlight, danger=red), "…" expands a popover with `context_md` (markdown, reuses the basic renderer — if F10 is not merged, `react-markdown` directly) + input "reply with text…" (→ `freeText`). Sort by age (oldest on the left); subtle entry animation; counter in the corner.
- Actions: click on an option → `ask.resolve {choiceId}`; `x` → `dismissed`; button "go to session" focuses the tab (answering does NOT switch tabs).
- Mirror chip (permission/elicitation): no answer buttons in v1 — only "go to session" (you answer there in the TUI).
- Keyboard (C6 `leader+d`): focuses the taskbar; ←/→ navigates chips; `1..6` picks an option; `enter` = default/primary; `x` dismisses; `esc` exits. Visible focus ring.
- Height 0 when empty; never overlaps the terminal (the layout reserves the space only when there are chips).

## Acceptance

1. 2 sessions with simultaneous asks: chips coexist with distinct colors; answering each one delivers the result to the right session (validate in the terminal).
2. 100% keyboard flow: `leader+d`, navigate, answer with a number — no mouse.
3. `free_text` arrives in the tool result; dismiss returns status `dismissed` to the model.
4. An expired ask (`timeout_s`) disappears from the taskbar on its own (`ask.resolved` event with status timeout).
5. Unit: keyboard navigation and option→resolve mapping (testing-library).
