# Canvas cost, measured once (F46)

- Date: 2026-12-13.
- Request, typed as the operator would: `show me a three-screen sign-up flow as a canvas`.
- Then one round of two whole-board comments, sent with **Send 2 comments**:
  - board 1: `Make the main button full width on this screen.`
  - board 2: `Add a Back link to the previous screen.`
- Setup: the e2e harness (temp home, port ≥ 20000), Claude Code 2.1.346, model `sonnet`
  (Sonnet 5.5), the operator's user settings, `--dangerously-skip-permissions`.
- The model wrote the draft to its own session scratch folder (outside the project): `draft: true`, 3 boards.
- Source: the session's transcript (`~/.claude/projects/<folder>/<session>.jsonl`), usage of the last
  entry per message id, summed per turn. Best effort: the transcript layout is not a contract.
- Durations: from the prompt's submit to the session back at `idle` (C4), as the harness polls it.

| Turn | Tool calls | Model requests | Input | Cache write | Cache read | Output | Design file after | Duration |
|---|---|---|---|---|---|---|---|---|
| request | 5: `Skill` ×2, `ToolSearch`, `Write`, `ui_canvas_open` | 4 | 8 | 45,936 | 191,083 | 2,031 | 3,073 bytes | 14.0 s |
| two comments | 3: `Edit` ×3 | 2 | 6 | 1,268 | 130,983 | 1,010 | 3,171 bytes | 8.9 s |

- The comment turn read nothing: the file was already in the conversation; three `Edit`s, 98 bytes added.
- Input per model request: 59k (request turn) and 66k (comment turn) tokens, almost all cached
  context; the design file is about 1k of it.
- One run, one model, one request: a sample, not a rate.
