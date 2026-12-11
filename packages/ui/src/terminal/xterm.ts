import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import { HEADLESS_SCROLLBACK } from '@augdeck/shared';
import '@xterm/xterm/css/xterm.css';

/** Mono font is a CSS var on the host element; there is no settings system in v1. */
const FONT_VAR = '--augdeck-font-mono';
const FALLBACK_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const FONT_SIZE = 13;

const THEME: ITheme = {
  background: '#0d1117',
  foreground: '#e6edf3',
  cursor: '#e6edf3',
  cursorAccent: '#0d1117',
  selectionBackground: '#264f78',
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#58a6ff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: '#6e7681',
  brightRed: '#ffa198',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc',
};

export type RendererKind = 'webgl' | 'dom';

export interface XtermMount {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  renderer: RendererKind;
  dispose: () => void;
}

function fontFamily(host: HTMLElement): string {
  const value = getComputedStyle(host).getPropertyValue(FONT_VAR).trim();
  return value.length > 0 ? value : FALLBACK_FONT;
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
  const term = new Terminal({
    allowProposedApi: true,
    cursorBlink: true,
    fontFamily: fontFamily(host),
    fontSize: FONT_SIZE,
    scrollback: HEADLESS_SCROLLBACK,
    theme: THEME,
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

  return {
    term,
    fit,
    search,
    renderer: webgl === null ? 'dom' : 'webgl',
    // A WebGL context survives its terminal unless the addon is disposed first.
    dispose: () => {
      webgl?.dispose();
      webgl = null;
      term.dispose();
    },
  };
}
