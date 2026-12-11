# Smoke on Windows — script for the operator

Nothing in the augdeck has been validated on Windows. This script is acceptance 1 and 2 of
`docs/features/F26-multiplatform.md` in the form that can be run today, **before** F26 exists.
It is written to be copied to the Windows machine and followed top to bottom.

Commands marked `cmd>` are for the **Command Prompt**; `ps>` are for **PowerShell**. The difference
matters: `echo {}` in cmd prints `{}`, in PowerShell it does not.

## 0. Prerequisites

- Node 22.17.1 and `pnpm` ≥9.
- `claude` on the PATH. Check **which** file it is:
  ```
  cmd> where claude
  ```
  Note the extension (`claude.cmd`, `claude.exe`, …) — it is the cause of failure no. 1 below.
- `curl.exe`, which already ships with Windows 10 1803+:
  ```
  cmd> where curl.exe
  cmd> curl.exe --version
  ```
  If it does not exist, stop and tell me: the Windows shim depends on it.

## 1. Start without an installer

There is no installer script and no autostart. By hand:

```
cmd> git clone git@github.com:EriksonBahr/augdeck.git && cd augdeck
cmd> pnpm i && pnpm -w build
```

Two terminals, leave both open:

```
cmd> node packages\daemon\dist\index.js
cmd> pnpm --filter @augdeck/ui dev
```

Check that the daemon answered:

```
cmd> curl.exe -s http://127.0.0.1:7777/healthz
```
Expected: `{"ok":true,"version":"0.1.0"}`.

## 2. Point the hooks at the Windows shim

`plugin\hooks\hooks.json` has 20 entries pointing at `shim.sh`, which does not run on Windows.
Replace **all** of them with `shim.cmd` (find and replace in the file). **Do not commit this.**
Since F26 the entries name an extensionless `hooks/shim`, which Windows resolves to `shim.cmd`
(C2), and this step is not needed.

Test the shim in isolation, before opening the UI. With the daemon **up**:

```
cmd> echo {} | plugin\hooks\shim.cmd Stop
cmd> echo {} | plugin\hooks\shim.cmd SessionStart
```

| Command | Expected |
|---|---|
| `Stop` | **nothing** printed, and `echo %ERRORLEVEL%` = 0 |
| `SessionStart` | one line of JSON from the daemon, and `ERRORLEVEL` = 0 |

Now with the daemon **down** (close its terminal) — this is the test that matters most:

```
cmd> echo {} | plugin\hooks\shim.cmd Stop
cmd> echo %ERRORLEVEL%
```

It has to exit **0 and without hanging**, in under 2s. A dead daemon can never cost the session anything;
if this hangs or returns non-zero, stop and tell me — it is a violation of C2's principle.

## 3. The two silent failures

Both make the session **come up looking healthy**. That is why there are separate steps
to tell them apart.

**Failure no. 1 — `claude.cmd` defeats detection.** `pty/manager.ts:85` tests
`basename(cmd) === 'claude'`; with `claude.cmd` it gives `false`, `--plugin-dir` is never passed and the
plugin does not load.

**Failure no. 2 — the hook does not arrive.** Identical consequence, different cause.

Common symptom of both: the terminal works, but the fleet never leaves `starting`, no panel
appears and the activity feed stays empty.

To tell them apart:

1. If step 2 (isolated shim) worked, the hooks are fine → it is **no. 1**.
2. Confirm no. 1 by asking inside the session: `/mcp`. If the `augdeck` server does **not** appear in the
   list, the plugin did not load.

## 4. M1 smoke — the TUI has to render right (ConPTY)

Open `http://127.0.0.1:5173`, create a session pointing at any project folder. It is not
"it opened": look at each item.

- [ ] **Colors** of the `claude` TUI correct (the orange header, the dimmed status text).
- [ ] **Cursor in the right position** while typing — not one line above/below, not offset.
- [ ] **Resize**: drag the divider / resize the window. The text has to **reflow** without
      leaving garbage, without duplicating lines and without cutting the prompt.
- [ ] **Fluid** typing, with no lost characters or duplicated echo.
- [ ] Scrollback preserved when scrolling up.

If anything here fails, take a screenshot — it is the hardest item to describe in text and the most
likely to go wrong (ConPTY has its own resize semantics).

## 5. M2 smoke — state and decisions

In the session, ask for something that takes work (e.g.: "list the .ts files and summarize each one"). Check:

- [ ] The tab badge goes through `idle → working → idle`.
- [ ] Ask explicitly: *"call ui_ask asking A or B"* → a chip appears in the taskbar.
- [ ] Answer the chip **with the keyboard only**: `ctrl+space` `d`, then `1`. The chip goes away and the result
      reaches the terminal.
- [ ] Ask for a mermaid panel → it renders as SVG, not as text.
- [ ] The fleet lists the session with its live state.

## 6. The number that decides the spec

Shim median, 20 runs, daemon **up**:

```
ps> $t = 1..20 | ForEach-Object { (Measure-Command { '{}' | cmd /c "plugin\hooks\shim.cmd Stop" }).TotalMilliseconds }
ps> ($t | Sort-Object)[10]
```

Reference already measured on macOS (median of 10):

| Shim | Median |
|---|---|
| `/bin/sh` + `curl` | **10ms** |
| `node` (boot + fetch) | 40ms |

Reading the result:

- **≤ 20ms** — the `.cmd` ties with unix; the node shim leaves the critical path for good.
- **20–200ms** — passes acceptance, but record the number; it is the real cost per event.
- **> 200ms** — fails acceptance 2. Plan B (node shim) comes in and the decision goes back to me.

## 7. What to send me back

1. The output of `where claude` and of `where curl.exe`.
2. Pass/fail for each checkbox in steps 4 and 5, with a screenshot of what failed.
3. The number from step 6.
4. Anything that hung — hanging is worse than failing, because it means the 2s cap is not
   holding.
