# F43 — App icon

Phase: 7 (product polish) · Effort: S · Depends on: F34 (desktop app)
Contracts: no bump
Ownership: `packages/desktop/build/**`, `packages/desktop/scripts/icon.mjs` (new),
`packages/desktop/package.json` (one script), `packages/desktop/src/main.ts` (the dock icon of an
unpackaged run), `packages/desktop/src/policy.ts` (`dockIcon`), `packages/desktop/test/icon.test.ts`
(new), `packages/ui/public/favicon.svg` (new), `packages/ui/index.html` (one `<link>`)

## Goal

- Today: `build/icon.png` is a blue square on a slate square, a placeholder.
- Target: one mark, drawn once as SVG, on the installers, the dock, the taskbar and the browser tab.

## The mark

The letter A drawn as a terminal prompt: a caret for the two strokes, the crossbar a cursor block.

| Part | Geometry on a 100 × 100 tile | Colour |
|---|---|---|
| tile | rounded square, radius 22 | `#14171c` |
| edge | 1.5 inside stroke, same radius | `#ffffff` at 10% |
| caret | polyline `28,73 50,25 72,73`, stroke 9.5, round caps and joins | `#f2f3f5` |
| cursor | rectangle `42,57` 16 × 8.5, radius 1.5 | `#f5a524` |

- The amber is the product's `needs_you` colour (F42 `--attention`): the one thing waiting for you.
- It reads at 16 px: two strokes and a block.

## Files

| File | What |
|---|---|
| `packages/desktop/build/icon.svg` | the source, 1024 × 1024: the tile at 824 × 824, centred, as macOS draws app icons |
| `packages/desktop/build/icon.png` | 1024 × 1024, rendered from the SVG, committed; electron-builder derives `.icns` and `.ico` from it as it does today |
| `packages/desktop/scripts/icon.mjs` | renders the PNG from the SVG with the Electron already installed; `pnpm --filter @augdeck/desktop icon` |
| `packages/ui/public/favicon.svg` | the tile full-bleed, for the browser tab |

- No new dependency.
- An unpackaged run on macOS (`pnpm --filter @augdeck/desktop dev`) sets the dock icon from
  `build/icon.png`; a packaged one already has it.

## Acceptance

1. `pnpm --filter @augdeck/desktop icon` rewrites `build/icon.png`; run twice, `git status` is clean.
2. `packages/desktop` test: `icon.png` is a 1024 × 1024 PNG; `icon.svg` and `favicon.svg` hold the
   caret and the cursor with the colours above.
3. `pnpm -w build && pnpm -w typecheck && pnpm -w test` exit 0.
4. `pnpm --filter @augdeck/desktop dist` on macOS produces an app whose `Contents/Resources/icon.icns`
   exists; the report carries a screenshot of the icon at 512 and at 16 px.
5. Human check: the icon in the Dock and in Finder beside other apps; Windows and Linux installers
   have never been opened (STATUS), so their icon is unverified.

## Traps

- `capturePage` on a hidden window rejects with `UnknownVizError` (Electron 45, macOS). The script
  draws the SVG on a 1024 px canvas instead: its size does not follow the display's scale factor (2
  on a Retina Mac).
- GPU and software raster give different bytes for the same SVG, each stable on its own. The script
  turns hardware acceleration off. Byte stability is measured on one Mac only: another OS may render
  other bytes, so re-render only when `icon.svg` changes.
- The daemon serves every file but `index.html` as `immutable` for a year. `favicon.svg` is not
  hashed: a browser that has it keeps the old mark after a change until its cache is cleared.
- At 16 px (the `.icns` 16 × 16 at 1x) the tile is 13 px and the cursor about 2 × 1 px: two light
  strokes and an amber dot rather than a block.
- F14's badge appends its own `<link rel="icon">` after this one. Blink lists the later link first
  (Electron's `page-favicon-updated`), so the badge still shows while it is set.
