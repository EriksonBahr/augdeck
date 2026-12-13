import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { HEADLESS_SCROLLBACK } from '@augdeck/shared';
import { TERMINAL_FONT_SIZE, TERMINAL_THEME, tokenValue, whenTerminalFontReady } from '../theme';
import '@xterm/xterm/css/xterm.css';

export type RendererKind = 'webgl' | 'dom';

export interface XtermMount {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  renderer: RendererKind;
  dispose: () => void;
}

/** Shells bind word motion to these, not to the plain alt-modified CSI xterm sends. */
const ALT_ARROWS_MAC: Partial<Record<string, string>> = {
  ArrowLeft: '\x1bb',
  ArrowRight: '\x1bf',
};
const ALT_ARROWS: Partial<Record<string, string>> = {
  ArrowLeft: '\x1b[1;5D',
  ArrowRight: '\x1b[1;5C',
  ArrowUp: '\x1b[1;5A',
  ArrowDown: '\x1b[1;5B',
};

function altArrowsAsWordMotion(term: Terminal): void {
  term.attachCustomKeyEventHandler((event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return true;
    const table = /Mac/.test(navigator.platform) ? ALT_ARROWS_MAC : ALT_ARROWS;
    const sequence = table[event.key];
    if (sequence === undefined) return true;
    if (event.type === 'keydown') {
      event.preventDefault();
      event.stopPropagation();
      term.input(sequence, true);
    }
    return false;
  });
}

export function mountXterm(host: HTMLElement): XtermMount {
  const family = tokenValue('--font-mono');
  const fontArrival = whenTerminalFontReady();
  const term = new Terminal({
    allowProposedApi: true,
    cursorBlink: true,
    // A cell measured on a face still loading keeps the fallback's metrics: xterm's own monospace
    // stands in until the face is here.
    ...(fontArrival === null && family !== '' ? { fontFamily: family } : {}),
    fontSize: TERMINAL_FONT_SIZE,
    scrollback: HEADLESS_SCROLLBACK,
    theme: TERMINAL_THEME,
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(new WebLinksAddon());
  altArrowsAsWordMotion(term);
  term.open(host);

  let webgl: WebglAddon | null = null;
  try {
    webgl = new WebglAddon();
    term.loadAddon(webgl);
    webgl.onContextLoss(() => {
      console.warn('terminal: webgl context lost, falling back to dom');
      webgl?.dispose();
      webgl = null;
    });
  } catch (error) {
    console.warn('terminal: webgl unavailable, falling back to dom', error);
    webgl?.dispose();
    webgl = null;
  }

  let disposed = false;
  void fontArrival?.then(() => {
    if (disposed) return;
    // A new family re-measures the cell and gives the WebGL renderer a fresh atlas.
    term.options.fontFamily = family;
    fit.fit();
  });

  return {
    term,
    fit,
    search,
    renderer: webgl === null ? 'dom' : 'webgl',
    // A WebGL context survives its terminal unless the addon is disposed first.
    dispose: () => {
      disposed = true;
      webgl?.dispose();
      webgl = null;
      term.dispose();
    },
  };
}
