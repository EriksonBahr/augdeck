# F24 — Feedback reporter (bug/enhancement from the model itself)

> **The way out of the machine described here is replaced by F35.** The tool, the enrichment, the
> redaction and the outbox stand. The git sync, `feedback.repo`, the `synced` status and
> `/feedback-triage` do not: a report now waits for the operator, who opens it as a GitHub issue.

Phase: 4 (parallel with the phase's package; no dependency on F13/F16/F17/F18) · Depends on: F08 (MCP), F12 (SQLite)
Contracts: C3 (new tool — **bump by the orchestrator**), C5 (`feedback` table) · Ownership: `packages/daemon/src/feedback/**`; the tool registration in `mcp/tools.ts` and the skill line (F15) are integrated by the orchestrator at merge
Numbering: F21 (timeline), F22 (applets/P02) and F23 (tests gate) are reserved by pending proposals — the orchestrator adjusts if needed.

## Goal

The model is the primary user of the component vocabulary: it feels the gaps before any human. This feature gives it (and the operator, via a request in the session) a structured channel to report a missing component, a limitation, tool friction, a suggestion or a bug — with evidence (`wanted_shape`) and aggregatable across machines. The vocabulary evolves through real use, not brainstorming.

## Scope

- Tool `ui_feedback` (C3):

```ts
input:  { kind: "missing_component"|"component_limitation"|"tool_friction"|"suggestion"|"bug",
          summary: string(<=200), details_md?: string(<=2000),
          wanted_shape?: object }        // for missing_component: the JSON of the wanted component
result: { ok: true, id: string }         // id = sha256(kind + normalized summary), truncated
```

- **Server-side enrichment (zero tokens — the model only writes the semantic part)**: `origin = { host, os, arch, augdeckVersion, claudeVersion, contracts: {C1..C6: versions}, repoBasename, cwdHash: sha256, sid, claudeSessionId, ts }`. **Never** a full path, never a remote with credentials, never transcript content — the report references `claudeSessionId`; export is a later decision by the operator.
- **Redaction of `details_md`** before the outbox: filter for obvious secret patterns (AWS keys, `ghp_`/`gho_`, bearer tokens, connection strings) → `[redacted]`; and the tool's description instructs the model: *describe, don't paste — no code, no secrets in details_md*.
- **Outbox** (C5): table `feedback (id, report_json, status pending|synced, created_at, synced_at)`. Single writer = daemon; N concurrent sessions do not collide.
- **Git sync**: config `feedback.repo` (`~/.augdeck/config.json`; the team's sink: `git@github.com:EriksonBahr/augdeck-feedback.git`, already created with README/schema); best-effort flush of the outbox as append-only files `feedback/YYYY/MM/<ts>-<host>-<hash8>.json` + `git push` (retry with backoff; offline accumulates pending). No repo configured = local only, no error. Sync **never** blocks or breaks a session/tool call.
The daemon **never does a `pull`**: each machine only pushes its own reports, so the local clone
lags behind the others' pushes. Whoever reads the whole set (digest, aggregator, `/feedback-triage`)
pulls first — the local commit is never the complete picture.
- **Two-layer dedup**: the same session re-reporting the same `id` → the tool returns `{ok:true, id}` without duplicating (idempotent); across machines, the deterministic `id` lets the aggregator count occurrences (frequency is the prioritization data).
- **Integration with kind `other`** (if/when accepted): every `ui_panel_upsert` with kind `other` automatically generates a `missing_component` report with `wanted_shape` = the shape of `data` (keys + types, not values — privacy), dedup by shape-hash. Coupling point: `feedback/` exposes `fileAuto(report)` which the panels handler calls.
- **Skill (lines to integrate into F15)**: nonexistent kind → use the closest one AND file `ui_feedback` with `wanted_shape`; never contort in silence; max 1 report per issue per session; `ui_feedback` also applies when the operator asks "report this".

Out of scope: aggregator/digest (a separate scheduled routine, outside the daemon), GitHub Issues integration, attaching transcript/export, listing UI (v1: reports visible only via the activity feed, kind `lifecycle`).

## Acceptance

1. Real session: "report that a circular gauge component was missing" → the tool returns `{ok, id}`; a row in SQLite with the full `origin` (host/os/versions/contracts/cwdHash) and no absolute path at all in the JSON.
2. The same report 2× in the same session → 1 row in the DB, the same `id` returned.
3. With `feedback.repo` configured (local test git repo): flush creates a file `feedback/YYYY/MM/...json` and commits/pushes; running flush 2× → idempotent (no new file).
4. Offline (remote repo unreachable): reports accumulate `pending`, the session carries on normally, a later flush syncs everything.
5. Kind `other` (if present): upsert with new `data` → automatic report with the shape (keys+types, no values); 5 upserts of the same shape → 1 report.
6. Daemon with a corrupted/missing DB table → the tool degrades with a clear `isError`, no crash.
7. Unit: `id` normalization, shape extraction (keys+types), `origin` redaction (fixtures verifying the absence of paths/sensitive values).
8. Redaction: `details_md` with a test `ghp_…`/connection string → persists and syncs with `[redacted]`; the tool's description contains the describe-don't-paste instruction.
