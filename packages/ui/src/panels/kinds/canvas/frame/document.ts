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

/**
 * One board as a page in the F17 cage. The runtime and the shared styles land in `<head>`; the
 * explicit `<body>` puts the board's markup, all of it, under `body`, which is where `patch.ts`
 * parses a source and where its paths start.
 */
export function boardSrcdoc(source: string, styles: string, boot: Boot): string {
  return srcdocFor(
    [
      `<script>${RUNTIME}(window,${literal(boot)});</script>`,
      `<style data-augdeck-shared>${styles.replace(/<\/(style)/gi, '<\\/$1')}</style>`,
      '<body>',
      source,
    ].join(''),
  );
}
