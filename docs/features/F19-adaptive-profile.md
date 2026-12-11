# F19 — Adaptive profile (learn habits → suggest defaults)

> Tier 1 was built on named layouts (F18), which the pre-publication cut removed (C6 3.0.0): it needs another basis before dispatch.

Phase: 5 (post-MVP; only dispatch with ≥1 week of real MVP data) · Depends on: F09, F12, F18 · Parallel with: —
Contracts: C5 (policy 6 `actor`; migration 002 defined HERE — the orchestrator incorporates it into C5 at dispatch), C6 (layout defaults), C2 (tier 2: exception to fire-and-forget on SessionStart — requires a C2 bump by the orchestrator)
Ownership: `packages/daemon/src/profile/**`, `packages/daemon/src/db/migrations/002_profiles.sql`, minimal adjustments to the shim (`plugin/hooks/shim.sh` — tier 2 only)

## Goal

AugDeck learns, per repository, how the operator really uses the environment (last ~3 days) and suggests defaults — always explaining why, always with consent, never touching the current session.

## Principles (inviolable)

1. Deterministic, explainable heuristics; no ML/opacity.
2. Only `actor:"user"` counts as a preference (C5 policy 6) — policy or model actions never become evidence.
3. Suggestion via a chip (F18/F09 consent flow), with the signals in human language. Rate limit: 1 suggestion/day/repo; the same suggestion rejected 2× never comes back (persist in kv).
4. Adapt **defaults of future sessions**; never rearrange the open session.
5. Privacy: aggregates of local metadata (SQLite); never transcript content.

## Tier 1 — scorer + layout suggestion

- Migration 002: `profiles(repo_root TEXT PRIMARY KEY, computed_at INTEGER, stats_json TEXT)`.
- Scorer (runs at boot, 1×/day and on every SessionStart of the repo; cheap — query over the last 72h of `events` with exponential decay, half-life 36h):
  - % of focused time with each dock visible (sidebar/bottom/context) — from `layout.save` with `actor:"user"`;
  - engagement per panel kind: kept >30s = positive; closed <5s after creation = negative;
  - layouts applied manually in the first 5min of a session (strongest signal);
  - ask response rate via taskbar vs terminal.
- Cold start: <5 sessions in the repo → no suggestions.
- Decision: if the layout derived from the profile differs from the repo's current default by a clear margin (thresholds in the code, documented in the module itself) → chip: "In the last 3 days in this repo you opened git in 90% of the sessions and closed the context panel in 8 of 9. Make 'review' the default here? [apply] [ignore]". Apply → kv `layoutDefault:<repoRoot>` (new sessions of that repo are born with it).

## Tier 2 — profile → model context (flag `profile.injectContext`, default **off**)

- The aggregate becomes a sentence ≤300 chars (e.g.: "Operator here reads tasklists, ignores mermaid panels, answers asks via taskbar within seconds").
- Delivered via `SessionStart`: the shim, ONLY on that event, reads the daemon's response (hard 2s timeout) and emits `{"hookSpecificOutput":{"additionalContext":"..."}}`; no response → empty exit 0 (C2 1.0 behavior intact). The orchestrator bumps C2 to 1.1.0 with this exception documented.
- Effect: the skill (F15) becomes calibrated per operator/repo — the environment teaches the model how THIS human absorbs information.

## Acceptance

1. Scorer table tests with events fixtures (correct decay; windows; thresholds; cold start).
2. Fabricated 3-day history ("always opens git, closes contextual") → a new session in the repo produces a chip with a readable explanation; apply → new sessions of the repo are born with the default; other repos untouched.
3. Same suggestion rejected 2× → suppressed forever (kv proven); 1/day rate limit respected.
4. Mass `actor:"auto"|"model"` events do NOT change the profile (explicit poisoning test).
5. Tier 2 off (default): shim byte-identical to C2 1.0 on all events. On: `additionalContext` ≤300 chars injected; slow daemon (>2s) → the session starts normally without context.
