# e2e/

End-to-end scenarios: Gherkin features run by Playwright Test through playwright-bdd, against the
built daemon serving the built UI, in Playwright's Chromium, with the real `claude` as the agent.
Strategy and when to run what: [docs/03-TESTING.md](../docs/03-TESTING.md).

## Run

| Command (repo root, after `pnpm -w build`) | Runs |
|---|---|
| `pnpm e2e` | everything but `@desktop` |
| `pnpm e2e --tags "@panels and not @journey"` | a tag expression; any Playwright option after it |
| `pnpm e2e:smoke` / `pnpm e2e:no-agent` | `@smoke` / `@no-agent` |
| `pnpm e2e:desktop` | stages the built daemon into the app, then `@desktop` |
| `pnpm e2e:generative:rate --runs 3` | `@generative` N times, pass rate per request and layer |
| `pnpm --filter @augdeck/e2e typecheck` | tag lint, then `tsc` (part of `pnpm -w typecheck`) |

- Needs Claude Code 2.1+ logged in, first on `PATH` or named by `E2E_CLAUDE` (a file called `claude`).
- `E2E_MODEL` picks the sessions' model (default `sonnet`); `E2E_JUDGE_MODEL` the judge's.
- One worker, no retries: a flake is a finding, never retried away.
- Report: `e2e/playwright-report/` (`npx playwright show-report e2e/playwright-report`); traces on failure.
- A run lives in `$TMPDIR/augdeck-e2e/runs/<stamp>`: homes, daemon logs, `pids.jsonl`, `teardown.json`. The last 5 are kept.

## Rules

- A step drives the UI as an operator would; the daemon is only read, through `support/observer.ts` (a second viewer that sends nothing).
- A prompt is one line, names the tool and its arguments exactly, and ends "do nothing else" (`support/prompts.ts`).
- Assert identity and state (ids, `data-state`, fleet rows, panel tabs); never the model's prose, never terminal text across a layout change, never a duration.
- Web-first assertions and `expect.poll`; no sleeps outside the two polling loops (`settleFirstRunPrompts`, `heightSettles`).
- "AugDeck asks before the agent uses a tool" runs Claude Code with `--setting-sources project,local` (a `claude` script in the run folder that execs the real one) and project settings that ask: the operator's user hooks or the account's auto mode would answer first. Every other scenario runs with the operator's settings, hooks included.
- What a frame's own code may do (eval, network, storage, top) is never tested with Playwright's `evaluate`: CDP ignores the CSP. The frame reports on itself. Reading its DOM, text and boxes with `evaluate` is fine.
- Every daemon: `Deck.create` (temp home, free port ≥20000). Stop by pid; a run ends with nothing of its own alive.
- Product code: only `data-testid` may be added, and only when no accessible selector exists.

## Write a scenario

- Feature file in `features/` (journeys in `features/journeys/`): area tags on the `Feature:` line, slice and mode tags on the scenario; its description names the specs (`F12`, `C4`).
- No selector, id, port, path or timeout in a feature: those live in `steps/` (by domain noun) and `support/`.
- New step: reuse the vocabulary below before adding a phrase; `pnpm e2e` refuses a feature with a missing step.
- A new tag goes in the Tags table, and the Impact table here and in `docs/03-TESTING.md` (kept identical; the lint compares them).
- A scenario that fails on a product bug stays, tagged `@fixme`, with `Known bug: <what>` as its first description line; the lint prints the list, and the fix removes the tag. Never weaken the expectation instead.

## Step vocabulary

| Domain | File | Phrases (short) |
|---|---|---|
| daemon | `steps/daemon.ts` | AugDeck is running · asks before the agent uses a tool · parks sessions left idle for N minutes · restarts · stops · starts again · crashes and is started again · the page shows AugDeck connected with N sessions |
| guard | `steps/daemon.ts` | a page from "<origin>" is refused · a request naming the host "<host>" is refused · a bus connection from … is refused |
| sessions | `steps/session.ts` | a project folder · I open a session "x" in "folder" [inside the group "g"] · a session "x" is ready in "folder" · I ask "x" to set its goal to · I tell "x" the secret word · I ask "x" to run "cmd" in its shell · "x" finishes its turn · I switch to "x" [from the fleet] / close / rename · N Claude Code processes run under AugDeck |
| fleet, permission, parking | `steps/fleet.ts` | the fleet lists "x" as "<state>" · the fleet counts … · I allow it in the terminal · I park / resume "x" from the fleet · I keep "x" hot · I rename "x" to "y" from its fleet row menu |
| panels | `steps/panel.ts` | task list · progress · generic panel · cage probe · live "<view>" panel with state · the context dock is open on the panel "p" · I click "B" in the panel · AugDeck hears the action · the click reached "x" and it took a turn · I ask "x" to draw the wide diagram · the diagram is fitted / still fitted / drawn larger than fitted · I scroll over / zoom into (ctrl and the wheel) / drag / double-click the diagram · the view has moved along the diagram · I remember how large "text" is drawn in the panel "x" · I zoom the panel "x" in to N% · I set the panel "x" back to 100% from its percentage · "text" is drawn at N% in the panel "x" · the header of the panel "x" is drawn as before |
| layout | `steps/layout.ts` | I open / close the "fleet" / "context dock" · I toggle … with the leader key · zen mode on / off · I remember the terminal · the terminal is the same one · the collapsed "dock" counts N · the "dock" rail shows no count |
| diff, expand | `steps/diff.ts` | a git project folder "f" with a commit · I change / add the file "p" in "f" · I start a branch "b" / commit everything in "f" · I ask for the diff with the leader key / from the palette with "<action>" · I ask "x" to show the diff "id" titled "t" changing "p" · the diff lists "p" as "<status>" / does not list "p" · the diff summary reads · I open "p" in the diff · the diff shows "text" · I mark "p" as viewed · the diff reads "N of M viewed" · I refresh the diff · I pick the "<scope>" scope / the diff scope is · the diff has no scope or refresh · puts the files beside the chosen one · the dock says there is no diff because "…" · I expand the panel "x" [with the leader key] · I close the expanded panel with esc / Close · I press esc inside the panel "x" · the panel "x" is expanded / back in the dock · the expanded panel "x" shows "text" · I ask "x" to review the change "id" titled "t" with the findings "a" and "b" · I tell "x" to answer my review with its capital words as its goal · I show the panel "x" · the diff shows the comment "c" from Claude under its line · I dismiss the comment "c" · I comment "c" on line N of "p" · my comment "c" on "p" is / the comment "c" is "<state>" · the review bar reads · I send the review · Send says "…" · "x" took the review as one turn |
| canvas | `steps/canvas.ts` | a design file "f" of two boards in "folder" · a design folder "f" of two pages and a section in "folder" · I ask "x" to open the design file / folder "f" as the canvas "id" titled "t" · I ask "x" to replace "a" with "b" in the design file / stylesheet "f" with its Edit tool · the canvas shows the boards "a" and "b" · the canvas shows the boards "a" and "b" in a row, and "c" in a row below headed "s" · I click the link "l" on the board "t" · the canvas view is on the board "t" · the headings of the board "t" are drawn in "color" · I open the design "d" from the Designs menu · the panel titled "t" is in front · I click "B" on the board "t" N times · the board "t" shows "text" · I remember the board "t" · the board "t" is the same one · I click inside the board "t" · I drag the canvas background · I turn comments on in the canvas · I press esc in the canvas · comments are off in the canvas · I comment "c" on the button "B" of the board "t" / on the whole board "t" · the canvas holds N comments / no comment · I tell "x" to answer my canvas comments with their capital words / the heading of the first as its goal · I send the canvas comments · "x" took the comments as one turn · I save the canvas to the project · the canvas says it was saved to "p" · the file "p" in "folder" holds the design file "f" · the folder "p" in "folder" holds the design folder "f" |
| glossary | `steps/glossary.ts` | I ask "x" to declare that "label" means "m" · "x" has declared that "label" means "m" / nothing since the restart · the terminal of "x" marks "label" · I rest the pointer on the mark of "label" · the terminal explains "label" as "m" / nothing · I move the pointer off the terminal |
| groups, history, feedback | `steps/group.ts`, `steps/history.ts`, `steps/feedback.ts` | create / rename / remove / select a group · the group "g" names "x" · "x" sits inside the group "g" / is a loose session · I move "x" to the group "g" / take "x" out of its group from its fleet row menu · the fleet is scoped to · archive · history · palette · report / open an issue about a missing circular gauge · review on GitHub (stubbed) · dismiss |
| generated panels | `steps/generated-panel.ts` | I ask "x" in plain words for "…", judged by the "<rubric>" rubric · builds a live panel · is healthy · offers "<capabilities>" · costs no turn · the judge finds … meets its rubric |
| generated canvas | `steps/generated-canvas.ts` | "x" opens a canvas for it · the generated canvas is kept as "a folder in the project" · is healthy · has a board for each of "a, b" · a link … leads "a > b" · varies "a, b" / "name: a, b", and each knob changes what a board shows · I pan and zoom the generated canvas; then the generated-panel phrases for no turn and the judge |
| desktop | `steps/desktop.ts` | I start the desktop app [on the same home and port] · its window shows … · on macOS its tab strip is the window's title bar · I quit the desktop app · nothing the app started is left running |

## Privacy

- Attached daemon logs have the checkout path and the home folder replaced.
- The new-session dialog's recent folders are filtered to the temp dir before the page sees them (`App.open`).
- Traces, screenshots and the HTML report show the terminal, Claude Code's banner included; they stay in git-ignored folders and are never published.
- The judge gets only the request, screenshots and frame text, through `claude -p --safe-mode` with no tools, in a throwaway folder.

## Tags

| Tag | Kind | Covers |
|---|---|---|
| `@sessions` | area | open, switch, rename, close sessions; the tab strip |
| `@terminal` | area | the live terminal: PTY stream, typing, replay |
| `@state` | area | C4 states as the operator sees them |
| `@hooks` | area | plugin hooks reaching the daemon |
| `@fleet` | area | fleet sidebar, counters |
| `@panels` | area | typed panels: tasklist, progress, other, diagram zoom, panel zoom |
| `@panels-html` | area | `html` panels in the sandbox |
| `@panels-app` | area | live `app` panels |
| `@mcp` | area | the daemon's MCP tools as the agent calls them |
| `@plugin` | area | the plugin's skills and the MCP instructions |
| `@layout` | area | docks, rails, zen |
| `@expand` | area | a context dock panel opened over the window and back |
| `@diff` | area | the session folder's git diff on demand: summary, viewed marks, scopes; review comments sent to the session |
| `@canvas` | area | `canvas` panels: boards from a design file, live edits, comments sent to the session, save; a design drawn from a plain request (`@generative`) |
| `@glossary` | area | labels a session declares: their marks in the terminal, the meaning on hover |
| `@persistence` | area | restart, crash, resume |
| `@groups` | area | groups, fleet scope, context menu |
| `@parking` | area | park and resume |
| `@history` | area | archive and restore |
| `@feedback` | area | reports from the agent and filing them |
| `@security` | area | the loopback guard |
| `@desktop` | area | the Electron app; opt-in (`pnpm e2e:desktop`) |
| `@smoke` | slice | a few minutes touching every area |
| `@journey` | slice | an operator's sitting, many areas chained |
| `@generative` | slice | the agent designs a live panel or a canvas from a plain request; judged |
| `@no-agent` | mode | opens no session; no `claude` needed |
| `@fixme` | status | pins a reported product bug; skipped until the fix lands; a `Known bug:` line under the scenario says which |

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
