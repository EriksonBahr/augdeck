# F34 — Desktop app (Electron)

Phase: 6 (product) · Depends on: everything merged up to F33 · Contracts: no bump
Ownership: `packages/desktop/**`, `.github/workflows/release.yml`, one line in `.gitignore`

## Goal

One download, one app, one icon. No Node installed, no "start the server and open localhost".

## Design (KISS)

```
AugDeck (Electron app)            parent process
├─ window                         loads http://127.0.0.1:<port>, the UI the daemon serves
└─ augdeckd                       child (utilityProcess), today's daemon unchanged
   └─ claude × N                  grandchildren
```

- **The app is the parent; everything dies with it.** Quitting the app shuts down the daemon and the sessions. Durable state
  still holds: on reopening, tabs/panels/layout come back and each conversation reattaches with `--resume`.
- **Daemon and UI do not change.** The shell only packages and starts them. No line of
  `packages/daemon`, `packages/ui`, `packages/shared` or `plugin` is edited in this feature.
- **If a daemon is already answering on the port** (`/healthz` ok — `pnpm dev`, a daemon run from
  source), the app **does not start another one**: it opens the window on it and does not kill it on quit. Two
  daemons on the same `AUGDECK_HOME`, never.
- `AUGDECK_PORT` and `AUGDECK_HOME` from the environment are respected (it is how tests and the e2e scenarios isolate).
- Quitting with its own daemon alive asks for a single native confirmation.

## Shell

- Main process in TypeScript, no framework, no preload: `contextIsolation`, `sandbox`,
  `nodeIntegration: false`. The page gets no Electron API at all.
- Single instance (`requestSingleInstanceLock`): a second launch focuses the window.
- On macOS the window has no title bar of its own (`titleBarStyle: 'hiddenInset'`) and loads the
  page with `?chrome=inset`; the page's tab strip is the title bar (F44, C6 5.1.0). Windows and
  Linux keep the system's.
- Minimal menu: the C6 shortcuts (`cmd/ctrl+T`, `W`, `1..9`, `ctrl+space`) have to reach the page;
  no menu accelerator captures them. Copy/paste/quit keep working.
- `window.open` and navigation outside the daemon's origin: `http(s)` opens in the system browser,
  the rest is denied.
- Daemon log at `<AUGDECK_HOME>/daemon.log`. A daemon that does not start shows the error and the log's
  path, never a blank window.

## Packaging

- `electron-builder`. Targets: macOS arm64 (`dmg` + `zip`), Windows x64 (`nsis`), Linux x64
  (`AppImage` + `deb`).
- The daemon goes into the resources **in the repository layout** (`packages/{daemon,ui}`,
  `plugin/`, with `@augdeck/shared` inside the daemon's `node_modules`), which is what it already uses
  to find the UI, migrations and plugin. It stays outside the asar, in `Resources/augdeck`.
- Nothing is recompiled: `node-pty` and `better-sqlite3` (≥13) are N-API. The stage refuses to proceed if one
  of the two does not load under Electron.
- Auto-update: `electron-updater` with GitHub Releases. Checks at start, downloads in the background,
  installs on quit. An update failure never prevents the app from opening. Pre-releases count
  (`allowPrerelease`): every release is published as one.
- Signing via CI environment variables; without credentials the build comes out **unsigned** and warns.
- Release check, packaged build without auto-update (unsigned macOS and Windows):
  - 30 s after start, then every 6 h: one anonymous GET of
    `https://api.github.com/repos/<PROJECT_REPO>/releases?per_page=10`; `User-Agent: AugDeck`, no
    token, no cookie.
  - Pre-releases count, drafts and non-semver tags do not; only a version strictly newer than the
    app's (semver precedence) is announced.
  - A newer release: one OS notification per version per run, "AugDeck <version> is available";
    a click opens `https://github.com/<PROJECT_REPO>/releases/tag/<tag>` in the system browser.
  - macOS: the app menu gains "Download AugDeck <version>…", same page, for the rest of the run.
    Windows and Linux have no menu: the notification alone.
  - Nothing blocks or takes focus; every failure is one line in `daemon.log`. A build from source
    checks nothing.
  - Logic in `src/releases.ts` (version order, picking the release) and `menuTemplate`; the request,
    notification and timers in `src/main.ts`.

## Out of scope

Tray, login service, a daemon that outlives the app, performance changes, Mac App Store. The
desktop app is the installed way to run AugDeck; the other is from source.

## Acceptance

1. `pnpm -w build && pnpm -w test` green; the suite gains no Electron dependency.
2. `pnpm --filter @augdeck/desktop dev` opens the window with the UI connected, on an isolated `AUGDECK_HOME`
   and a high port.
3. A packaged build for the local OS installs and opens; creating a session with a fake `AUGDECK_CMD`
   shows the live terminal (proves `node-pty` loaded on Electron's ABI) and persists
   (`better-sqlite3`).
4. Quitting the app: no `augdeckd` process nor any child of it is left (verified by pid).
5. With a daemon already running on the port, the app reuses it and quitting does not take it down.
6. **Human check**: `cmd+T`, `cmd+W`, `cmd+1..9` and `ctrl+space` with hands on the keyboard, in the packaged
   app. CDP delivers keys straight to the renderer and passes green where the user cannot
   (trap recorded in F27).
7. **Not provable here**: end-to-end signing/notarization and auto-update depend on
   credentials and a published release — the report says exactly what is missing.
8. Release check: `test/releases.test.ts` pins version order, the newest strictly newer
   pre-release, drafts and odd tags skipped, and the page URL built from the repository;
   `test/policy.test.ts` pins the menu item. **Human check**: an unsigned packaged build older than
   the newest release shows the notification once, the click opens the release page, and on macOS
   the app menu holds "Download AugDeck <version>…".
