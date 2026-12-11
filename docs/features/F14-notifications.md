# F14 — OS notifications, favicon badge and unread

Phase: 3 · Depends on: F07 · Parallel with: F11, F12
Contracts: C4 (states/flags) · Ownership: `packages/ui/src/notify/**`

## Goal

When the window is not in focus, the operator still knows who needs them — without duplicating Claude Code's own notices.

## Spec

- **Web Notifications API**: ask for permission on the first needs_you (not on load); notify ONLY with `document.hidden || !document.hasFocus()`, for: (a) a session enters `needs_you` (title: "「api」 needs you", body: truncated question/permission), (b) a `Stop` that produces unread (title: "「api」 finished", body: lastMsgPreview).
- Anti-spam rules: max 1 notification per session per 10s (groups: "「api」 2 pending"); needs_you has priority over unread; click → `window.focus()` + focus the tab (keep the sid in the payload).
- **Favicon badge**: dynamic canvas — total needs_you counter (red) or unread dot (neutral); zero pending = clean favicon. **Page title**: `(2●) AugDeck` following the same counter.
- Sound: off by default; a simple toggle in the palette ("Toggle notification sound"), persisted in localStorage; play only for needs_you.
- Integration note (plugin README, coordinate with F06 via the orchestrator if needed): recommend turning off claude's native notification channels in augdeck sessions to avoid double notices.

## Acceptance

1. Minimized window + `ui_ask` → OS notification; click focuses the window and the right tab.
2. Focused window → NO OS notification (only badge/taskbar).
3. Favicon shows the counter with 2 pending and clears on resolving; the title follows.
4. Burst of 5 needs_you from the same session in 3s → 1 grouped notification.
5. Permission denied by the user → the app stays 100% functional (badges/taskbar), without asking again on every event.
