# Testing

Two tiers. Each proves what the other cannot, and neither stands in for the other.

## Tiers

| | Unit and contract | End-to-end |
|---|---|---|
| Command | `pnpm -w test` | `pnpm e2e` |
| Where | `packages/*/test`, vitest | `e2e/features/*.feature`, Playwright + playwright-bdd |
| Runs | built daemon pieces in-process; fake PTY command (`bash`) | built daemon serving the built UI, Playwright's Chromium, the real `claude` |
| Proves | every rule and transition, contract shapes (golden fixtures), edge cases, error paths | that the pieces meet: hooks reach the state machine, MCP calls reach a panel, a click reaches the agent, a restart brings the work back |
| Must not | start `claude`, open a port it did not pick, take more than seconds | assert model prose, terminal text across a layout change, timings; stand in for a missing unit test |
| Cost | free, about a minute | real turns on the operator's Claude login; minutes per area, the whole suite well under an hour |
| Credentials | none | a logged-in `claude` 2.1 or newer on `PATH` (or `E2E_CLAUDE`) |
| Where it runs | every commit, CI | this machine only; never in CI |

## When a change needs which

- Every commit: `pnpm -w build && pnpm -w typecheck && pnpm -w test`. `typecheck` also lints the e2e tags.
- Before merging a change: the e2e tags its paths name in the Impact table below (`pnpm e2e --tags "<tags>"`).
- Before a release: the whole suite (`pnpm e2e`) and the desktop scenarios (`pnpm e2e:desktop`).
- A new behaviour gets its unit test first; a scenario only when the behaviour crosses a process boundary an operator would notice.
- A bug that escaped both tiers gets a unit test for the rule and, if it lived in the seam, a scenario.

## End-to-end rules

- Local only: needs the operator's logged-in `claude`; no CI job, no token in GitHub.
- Every daemon gets a home under the OS temp dir and a free port of 20000 or above; the harness refuses `7777` and any home outside the temp dir.
- Processes are stopped by the pid the harness started, never by name; a run ends with nothing of its own alive and no port of its own listening.
- The model is `E2E_MODEL` (default `sonnet`), passed to every session as `ANTHROPIC_MODEL`.
- Prompts name the tool and its exact arguments; assertions read identity and state (panel id, state badge, fleet row), never what the model wrote.
- No retries: a flake is a finding. A scenario that fails on a reported product bug is kept and tagged `@fixme` with a `Known bug:` line; the typecheck lint lists them, and the fix removes the tag.
- Side effects outside the temp dir, by Claude Code itself: a trust entry per scenario folder in `~/.claude.json` (stable paths, so a bounded list) and transcripts under `~/.claude/projects/`.
- Sessions run with the operator's user settings, so the operator's user hooks see every e2e session. The permission scenario alone drops them (`--setting-sources project,local`): a hook that answers every tool call would decide before Claude Code asks.

## Generated panels (`@generative`)

The agent designs a live panel (`generated-panels.feature`) or a canvas (`generated-canvas.feature`) from a request in plain operator language. Three layers decide.

| Layer | Checks | Decided by | Fails the run |
|---|---|---|---|
| 1 health | an `app` panel of the session appears; frame renders with no error box and no CSP violation; real content of non-zero height; the reported height settles; no horizontal overflow at the default, a narrower and a wider dock; the view survives both resizes; view and state within the C3 limits | code | yes |
| 2 behaviour | each requested capability is a control (role and name, or visible text, matched loosely); using it changes what the panel shows; no error box; looking around costs no turn; where the request asks for a report back, the click reaches the agent as a panel action and the session reacts | code | yes |
| 3 rubric | screenshots of the main states and the frame text, with the request, answered by `claude -p` (`E2E_JUDGE_MODEL`, default `sonnet`) as yes/no JSON per fixed question; questions are critical or advisory | model | a critical "no" does; an advisory "no" is reported; an answer that is not the JSON asked for fails the judge step, once retried |

A canvas, decided by the same rules:

| Layer | Checks |
|---|---|
| 1 health | a `canvas` panel of the session appears (an `app` or `html` one instead fails); at least two boards; no `problem`, no `notes`, no notice; every board has real content of non-zero height and no horizontal overflow at its own size; the boards log no error and no CSP violation; the design within the C3 limits; a design the request keeps is a folder inside the session folder, with a `README.md` |
| 2 behaviour | each screen the request names is a board (title matched loosely); where the request implies a flow, a link on one named board fits the view to the next; every option of every knob changes what a board shows; each variation the request names is a knob option or a board, or a named knob shared by the boards; pan, zoom, a knob and a link cost no turn |
| 3 rubric | as above, from each board drawn at its own size, the whole canvas fitted, up to two fitted after a knob switch, and the boards' text |

- Every run attaches the request, screenshots, frame text, the view the agent sent and the judge's answers.
- `pnpm e2e:generative:rate --runs N` repeats the set (default 3) as separate runs and prints the pass rate per request and per layer; nothing is retried inside a run. A single `pnpm e2e` fails on any failed layer.
- A failure here is a finding about the plugin's skills and the MCP instructions as much as about the code: read the attached view and the judge's reasons before changing either.

## Impact

| Changed | Run |
|---|---|
| `packages/shared/**`, C1, `e2e/support/**` | everything: `pnpm e2e` |
| `packages/daemon/src/{server,loopback}.ts`, `auth/**`, `webui/**` | `@security @smoke` |
| `packages/daemon/src/bus/**` | `@smoke @sessions @terminal @persistence` |
| `packages/daemon/src/pty/**`, `packages/ui/src/terminal/**` | `@sessions @terminal @layout @persistence @glossary` |
| `packages/daemon/src/state/**`, C4 | `@state @fleet @parking @history @groups` |
| `packages/daemon/src/hooks/**`, `plugin/hooks/**`, C2 | `@hooks @state @fleet` |
| `packages/daemon/src/mcp/**`, `plugin/.mcp.json`, C3 | `@mcp @panels @panels-html @panels-app @canvas @feedback @glossary @generative` |
| `packages/daemon/src/mcp/instructions.ts`, `plugin/skills/**` | `@plugin @panels @canvas @generative` |
| `packages/ui/src/panels/**` | `@panels @panels-html @panels-app @expand` |
| `packages/ui/src/panels/kinds/app/**` | `@panels-app @mcp @generative` |
| `packages/ui/src/panels/kinds/html/**` | `@panels-html @panels-app` |
| `packages/ui/src/shell/**`, C6 | `@sessions @layout @groups @history @fleet @expand @diff` |
| `packages/ui/src/fleet/**` | `@fleet @state` |
| `packages/daemon/src/{db,persist,conversations}/**`, C5 | `@persistence @history @groups` |
| `packages/daemon/src/{home,identity}.ts` | `@persistence @desktop` |
| `packages/daemon/src/platform/**` | `@sessions @parking @persistence @desktop @diff` |
| `plugin/.claude-plugin/**` | `@smoke @hooks @mcp @plugin` |
| `packages/ui/src/state/**` | `@smoke @sessions @fleet @panels @groups` |
| `packages/ui/src/keys/**` | `@layout @sessions @expand @diff` |
| `packages/daemon/src/groups/**` | `@groups` |
| `packages/daemon/src/{git,git-diff,review}/**`, `packages/ui/src/panels/kinds/diff/**` | `@diff` |
| `packages/daemon/src/canvas/**`, `packages/ui/src/panels/kinds/canvas/**`, `plugin/skills/augdeck-canvas/**` | `@canvas` |
| `packages/daemon/src/glossary/**`, `packages/ui/src/glossary/**` | `@glossary` |
| `packages/daemon/src/parking/**` | `@parking @history` |
| `packages/daemon/src/feedback/**`, `packages/ui/src/shell/FeedbackDialog.tsx` | `@feedback` |
| `packages/desktop/**` | `@desktop` |
| a release | everything, then `@desktop` |
