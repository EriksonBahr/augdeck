---
name: release
description: Use when asked to cut, publish or document an AugDeck release - deciding the version, writing the notes, publishing the release so the workflow builds the desktop installers, then checking that an installer opens. Triggers - "create a release", "cut a release", "publish the version", /release.
---

# Release

- Publishing a release on GitHub is what builds the desktop installers. Nothing ships per commit.
- Installed apps with auto-update on take a published release by themselves: the gate is not
  ceremony.
- Needs the owner's explicit OK.

## 1. Gate — refuse to cut on any of these

- `git status` dirty, or `main` not pushed.
- `pnpm -w build && pnpm -w typecheck && pnpm -w test` not green **on the tree being tagged**.
  Run them; do not trust a green from earlier in the session.
- `pnpm e2e`, then `pnpm e2e:desktop`, not green on this machine with a logged-in `claude` (local only, never in CI: [docs/03-TESTING.md](../../../docs/03-TESTING.md)).
- A wall-clock assertion in the diff: the workflow re-runs the suite on shared runners first, and a
  timing that fails there publishes the release with **no installers**.
- A contract (`docs/contracts/C*.md`) bumped without its consumer: the version test in
  `feedback/origin.ts` catches it, so a green suite is the proof.

## 2. Decide the version

`vMAJOR.MINOR.PATCH`:

| Part | When |
|---|---|
| PATCH | fixes only, no contract touched |
| MINOR | a new feature, or any C1–C6 bump |
| MAJOR | a user has to do something by hand after updating |

- Set it in every `package.json` (root and `packages/*`) and in `VERSION` in
  `packages/daemon/src/server.ts` (what `/healthz` and `hello` report).
- The workflow refuses a tag that differs from the root `package.json`; the updater offers what
  that file says.
- Commit, push, *then* publish.

## 3. Write the notes

Terse, in this order; skip an empty section; never "various improvements":

1. One line: what the release is for.
2. What landed: one line per item, feature-first. No commit dump.
3. Contracts bumped: `C2 1.2.0 → 1.3.0`. The breaking-change signal; never folded into prose.
4. Migrations: whether one landed. Any migration makes an older build refuse the database (C5
   policy 8), so going back needs a copy of `state.db` from before it. Say so.
5. What a user must do by hand, if anything.
6. Known broken or not yet validated.

## 4. Publish

```bash
gh release create vX.Y.Z --title "vX.Y.Z — <what it is for>" --notes-file <file>
```

`.github/workflows/release.yml` then runs:

| Job | What |
|---|---|
| `verify` | build, typecheck, test at the tag |
| `desktop` | one runner per OS: macOS arm64 `dmg` + `zip`, Windows x64 `nsis`, Linux x64 `AppImage` + `deb`, uploaded with their blockmaps and the `latest*.yml` the updater reads |

## 5. Check the assets

```bash
gh run watch
gh release view vX.Y.Z --json assets --jq '.assets[].name'
```

- Every OS has its installers and its `latest*.yml`.
- A platform without its `latest*.yml` never sees the release from an installed app, silently.

## 6. Check that an installer opens

- Install the one for this machine, then open it on a throwaway home and a free port, never on a
  daemon already running:

  ```bash
  AUGDECK_HOME="$(mktemp -d)" AUGDECK_PORT=7999 <the installed app's executable>
  ```

- The window shows the UI connected.
- A new session renders a live terminal.
- Quit and reopen on the same home: the tab is back with its conversation.
- Any of these fails → the release does not work, whatever the workflow said.
