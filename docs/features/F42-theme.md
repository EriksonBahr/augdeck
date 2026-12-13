# F42 — Theme: tokens, type and fonts

Phase: 7 (product polish) · Effort: M · Depends on: nothing in flight
Contracts: no bump. Glyphs and states stay as C4 "Visual mapping" says; only colours and type change.
Ownership: `packages/ui/src/theme/**` (new), every `*.css` under `packages/ui/src`, `packages/ui/src/main.tsx`,
`packages/ui/src/terminal/xterm.ts`, `packages/ui/src/panels/kinds/mermaid-loader.ts`, `packages/ui/package.json`,
`packages/ui/test/theme/**` (new), `docs/02-CONVENTIONS.md` (two stack rows, already written);
also, as built: `pnpm-lock.yaml`, `packages/ui/src/notify/badge.ts` (favicon colours, acceptance 1),
`packages/ui/src/panels/kinds/MermaidPanel.tsx` (`mermaidConfig()`), `packages/ui/test/notify/acceptance.test.ts`

## Goal

- Today: 46 raw colours across 2,800 lines of CSS and two `.ts` files, six unused variables in
  `styles.css`, the palette of another product, text at 10 and 11 px, secondary text at 4.1:1.
- Target: one module owns colour, type and radius; every other file names a token. A new look is an
  edit to one file.

## Module

`packages/ui/src/theme/`, the only place a colour or a font family is written.

| File | Holds |
|---|---|
| `tokens.css` | the custom properties below, on `:root` |
| `fonts.css` | the two bundled families |
| `base.css` | `body`, the global focus ring, dockview's `--dv-*` variables set from tokens |
| `terminal.ts` | `TERMINAL_THEME` (xterm `ITheme`), `TERMINAL_FONT_SIZE`, `whenTerminalFontReady()` |
| `index.ts` | imports the three stylesheets; re-exports `terminal.ts` and `mermaidThemeVariables()` |

- `main.tsx` imports `./theme` before anything that renders. `styles.css` is deleted.
- Callers: `terminal/xterm.ts` (theme, size, font readiness), `panels/kinds/mermaid-loader.ts`.
- No React context, no store, no setter: there is one theme.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--bg-app` | `#0e1014` | window chrome: tab strip, rails, status line |
| `--bg-surface` | `#14171c` | docks, panes, dialogs' fields |
| `--bg-raised` | `#1c2027` | active tab, menus, dialogs, cards |
| `--bg-hover` | `#232832` | hover and selected rows |
| `--bg-terminal` | `#0b0d10` | the terminal and nothing else |
| `--border` | `#262b34` | separators |
| `--border-strong` | `#39404d` | inputs, buttons, menus |
| `--text` | `#e7e9ee` | primary |
| `--text-muted` | `#a6adba` | secondary |
| `--text-subtle` | `#868e9d` | tertiary: ages, indexes, placeholders |
| `--accent` | `#8c9eff` | selection, focus, links, `working`, unread |
| `--accent-soft` | `rgb(140 158 255 / 16%)` | selected row, accent fills |
| `--on-accent` | `#0b0d10` | text on an accent fill |
| `--attention` | `#f5a524` | `needs_you`, and only that |
| `--attention-soft` | `rgb(245 165 36 / 15%)` | its fills |
| `--success` | `#3ecf8e` | done, connected, additions |
| `--danger` | `#f2555a` | `dead`, errors, deletions |
| `--danger-soft` | `rgb(242 85 90 / 15%)` | its fills |
| `--scrim` | `rgb(5 6 8 / 65%)` | behind an overlay |
| `--shadow-overlay` | `0 8px 24px rgb(0 0 0 / 50%)` | menus, dialogs |
| `--font-ui` | `'Inter Variable', system-ui, sans-serif` | everything but code |
| `--font-mono` | `'JetBrains Mono Variable', ui-monospace, Menlo, Consolas, monospace` | terminal, diff, code |
| `--text-base` / `--text-sm` / `--text-xs` | `13px` / `12px` / `11px` | names · secondary lines · labels and badges |
| `--radius-sm` / `--radius-md` / `--radius-lg` | `4px` / `6px` / `10px` | chips · controls · dialogs |

- A colour the table does not cover (diff line backgrounds) is derived in the file
  that needs it with `color-mix()` from these tokens, or added here with its use. Never a raw value.
- `TERMINAL_THEME`: background `--bg-terminal`'s value, foreground `--text`'s, the ANSI sixteen kept
  as they are today except blue and bright blue, which become `#8c9eff` and `#aab6ff`. It is a
  constant in `terminal.ts`: xterm takes values, not variables.

## One meaning per colour

| State (C4) | Colour | Was |
|---|---|---|
| `needs_you`, a group's count of them | `--attention` | amber on the tab, red on the group badge |
| `working`, `starting`, unread, background work | `--accent` | blue |
| `dead` | `--danger` | red |
| `parked`, `idle` | `--text-subtle` | grey |

## Type

- 13 px names and body, 12 px secondary lines and counters, 11 px the floor (group headings, key
  hints, badges). No 10 px, no `em` or `rem` sizes left in the UI's own CSS.
- Counters and ages: `font-variant-numeric: tabular-nums`.
- Terminal: 13 px, `--font-mono`. The fit and the WebGL atlas are measured once the face is loaded
  (`whenTerminalFontReady`), or the grid is cut for the fallback's metrics.

## Fonts

- `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` (SIL OFL 1.1), imported by
  `fonts.css`, served from the UI bundle. No network at run time, the same face on macOS, Windows
  and Linux.
- Upright only: an italic the terminal asks for is synthesized.

## Out of scope

- The page's layout: nothing moves or changes size except through the type scale. F44 does that.
- `html` and `app` panel frames: their built-in style is byte-counted by C3 and stays.
- A light theme. The values are chosen (below) and not shipped: a frame follows the OS scheme, not
  the page's, and the terminal's colours belong to Claude Code's own theme. Both need an answer first.

| Token | Light value |
|---|---|
| `--bg-app` / `--bg-surface` / `--bg-raised` / `--bg-hover` | `#e9ecf1` / `#f6f7f9` / `#ffffff` / `#e4e8ee` |
| `--border` / `--border-strong` | `#d9dee6` / `#bcc3cf` |
| `--text` / `--text-muted` / `--text-subtle` | `#1a1d23` / `#4a5160` / `#5d6574` |
| `--accent` / `--attention` / `--success` / `--danger` | `#4050d8` / `#955000` / `#167a45` / `#c22f35` |

## Acceptance

1. `packages/ui/test/theme/no-raw-colour.test.ts`: no hex, `rgb(`, `hsl(` or `font-family` outside
   `packages/ui/src/theme/` in any `.css`, `.ts` or `.tsx` under `packages/ui/src`. Exempt, by path
   and with the reason in the test: the two frame stylesheets (`panels/kinds/html/wrapper.ts`,
   `panels/kinds/app/runtime.ts`, C3 byte counts).
2. `packages/ui/test/theme/contrast.test.ts`: `--text`, `--text-muted`, `--text-subtle` at 4.5:1 or
   more over `--bg-app`, `--bg-surface`, `--bg-raised`; `--accent`, `--attention`, `--success`,
   `--danger` at 4.5:1 or more over `--bg-surface`; `--on-accent` over `--accent`. Read from
   `tokens.css`, not from a copy.
3. No `font-size` under 11 px in `packages/ui/src` (same test file as 1).
4. `pnpm -w build && pnpm -w typecheck && pnpm -w test` exit 0.
5. `pnpm e2e --tags "@smoke or @layout or @terminal"` passes: the terminal is the same node across a
   layout change and its grid fits the bundled face.
6. Human check, a test cannot prove it: the app on a temporary home with three sessions, one in each
   of `working`, `needs_you` and `dead`; screenshots of the tab strip, the fleet, a tasklist panel,
   a diff panel and the palette in the report.

## Traps

- jsdom computes no custom property from a stylesheet: the tests parse `tokens.css` as text.
- `document.fonts.ready` resolves before a face nobody has used yet is loaded: ask for the face
  (`document.fonts.load`) with the terminal's size.
- A WebGL atlas built on the fallback face keeps its glyphs: rebuild it after the face arrives.
- dockview ships its own theme class with its own colours: set its `--dv-*` variables, do not fight
  its selectors.
- xterm measures its cell only when `fontFamily` or `fontSize` changes; setting the same family again
  does nothing. A terminal mounted while the face loads starts on xterm's default family and is handed
  `--font-mono` when it arrives: a real change, so a new measure and a new WebGL atlas, then a refit.
- The test bans `font-family` outside `theme/`: a component names a face through the `font` shorthand
  and a token (`font: var(--text-sm) var(--font-mono)`), and `kbd`, `code`, `pre`, `samp` get the mono
  face from `base.css`.
- A canvas (the favicon badge) and mermaid take values, not variables: they read the computed token
  when they draw (`tokenValue`), never at module load, before the stylesheet may apply.
- jsdom normalises a font list in a computed value (quotes, spaces): compare by face name.
- diff2html's dark scheme reads `--d2h-dark-*` from `:root`: set them on `.panel-diff-html`, from tokens.
- jsdom does compute a custom property from a `<style>` in its document; what it never sees is a
  stylesheet a module imports. `applyTokens` (`test/theme/tokens.ts`) puts `tokens.css` there for code
  that reads tokens.
