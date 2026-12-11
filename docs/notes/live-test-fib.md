# Live test — job with visual progress (fibonacci 20x, sleep 1s)

2026-08-02, architecture session (outside the orchestrator flow). Pure WS driver
(hello → session.create → pty.input of the prompt → event observation), real daemon,
`claude` 2.1.220 interactive with the plugin, cwd = repo root.

Prompt (PT, mentions "augdeck" explicitly — see caveat):
"Compute fibonacci iteratively for 20 iterations with a 1s sleep between each iteration
(a bash one-liner will do), and keep visual tracking of the progress as a augdeck
component while it runs."

## What the model did (timeline)

- 7.6s: **loaded the `augdeck` skill** (PreToolUse Skill) — first INTERACTIVE data point on risk no. 1.
- 18.6s: ToolSearch to load the deferred tools (as the skill teaches).
- 40s: ran the job as a **background Bash** and used **Monitor** to follow it.
- 43.6s: `ui_status "Running iterative fibonacci: 20 iterations, 1s apart"`.
- 45–70s: **ONE `fib` panel (markdown), 5 batched upserts** (0/20 → 4/20 → 12/20 → 16/20 →
  20/20), with a progress bar, latest value and table — never 1 upsert per iteration.
- 69.6s: `ui_status "Fibonacci run finished — F(20) = 4181"`.
- 81.8s: clean Stop. Total ~82s; estimated UI cost ~2-3k tokens.

## Readings

1. The model **composed on its own** the "self-reporting job + supervisor with coarse
   updates" pattern (P02) from the skill (which only teaches batching/milestones) + general competence:
   script emits progress → Monitor watches → batched upserts. The skill does NOT detail the pattern;
   it emerged anyway. P02 still holds for large N/long duration: here the model
   paid for the polling (Monitor + 5 upserts); with daemon-collect the recurring cost drops to zero.
2. **Risk no. 1, first interactive data point: the skill fired on a "do X" prompt.**
   CAVEAT: n=1 and the prompt mentions "augdeck" — a strong trigger. The implicit case still needs measuring
   (a work prompt that does not mention the augdeck) before calling the risk resolved.
3. Kind choice: it used `markdown` with a bar/table, not `tasklist` — correct for
   quantitative progress (tasklist is for discrete steps). Maybe worth 1 line in the skill
   legitimizing quantitative progress in markdown.

## Round 2 (2026-08-03) — A/B after the `progress` kind (C3 1.2.0)

Same prompt as round 1, new session. Result:

- The skill loaded again (10.5s); `ui_status` in PT (mirrored the prompt's language).
- **Used the typed `progress` kind on the first try** — the skill's new line took:
  `{"label":"Fibonacci iterativo","current":0,"total":20,"unit":"iterações","state":"running"}`.
- 9 upserts (0→4→8→10→12→16→18→20), ending with `state:"done"` and
  `latest:"fib(20) = 4181 — concluído"`; Monitor for the background job, as in round 1.
- Tokens: ~45 tok/typed update vs ~200 for round 1's markdown — more updates (9 vs 5) for
  less than half the total cost, and with the terminal state signaled to the UI.

Operational findings:

1. **State flap around Monitor**: `working → idle → working` in <1s when the model
   waits on background (intermediate Stop + re-invocation). Faithful to the hooks (C4 correct), but the
   tab badge blinks. Suggestion for the UI: ~2s hysteresis on the `working → idle` repaint.
   (The flap also knocked over the test driver of the intermediate round — the end condition "idle
   = done" is wrong; corrected to "idle stable for 8s with no background".)
2. Typed made the model more "talkative" (9 updates vs 5) — cheap enough not to
   matter, but if it bothers, the skill can suggest a cadence (~every 20% of the total).
