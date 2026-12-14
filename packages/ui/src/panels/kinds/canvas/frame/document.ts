import { srcdocFor } from '../../html/wrapper';
import { canvasRuntime, type Boot } from './runtime';

const RUNTIME = `(${canvasRuntime.toString()})`;

/** `<` escaped: the literal lands inside a `<script>`, where `</script` would end it. */
function literal(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const styleText = (css: string): string => css.replace(/<\/(style)/gi, '<\\/$1');

/** The empty placeholders `parse.ts` writes for stylesheet links; nothing else spells this. */
const PLACEHOLDER = /<style data-augdeck-link="([^"]*)"><\/style>/g;

/**
 * One board as a page in the F17 cage. The runtime and the shared styles land in `<head>`; the
 * explicit `<body>` puts the board's markup, all of it, under `body`, which is where `patch.ts`
 * parses a source and where its paths start. A page's own `<html>`, `<head>` and `<body>` tags
 * are parsed there too: their attributes join the root and the body, the rest lands under `body`.
 */
export function boardSrcdoc(source: string, styles: string, boot: Boot, sheets: Readonly<Record<string, string>> = {}): string {
  return srcdocFor(
    [
      `<script>${RUNTIME}(window,${literal(boot)});</script>`,
      `<style data-augdeck-shared>${styleText(styles)}</style>`,
      '<body>',
      source.replace(
        PLACEHOLDER,
        (_tag: string, key: string) =>
          `<style data-augdeck-link="${key}">${styleText(Object.hasOwn(sheets, key) ? (sheets[key] ?? '') : '')}</style>`,
      ),
    ].join(''),
  );
}
