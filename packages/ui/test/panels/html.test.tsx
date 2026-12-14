import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerData } from '@augdeck/shared';
import {
  clampHeight,
  frameMessage,
  HEIGHT_MAX,
  HEIGHT_MIN,
  HTML_CSP,
  HTML_SANDBOX,
  HtmlPanel,
  setPanelActionSender,
  srcdocFor,
} from '../../src/panels/kinds/html';
import { useAugDeckStore } from '../../src/state';
import { makePanel, renderHost, resetPanels, setPanels } from './harness';

const MARKUP = '<button id="go" onclick="augdeck.action(\'run\', {n: 1})">go</button>';

function focus(sid: string | null): void {
  act(() => useAugDeckStore.setState({ focusedSid: sid }));
}

function panelFrame(): HTMLIFrameElement {
  return screen.getByTestId('panel-html') as HTMLIFrameElement;
}

/** The host only trusts the window handle it created, so a test must post as that window. */
function postFromFrame(data: unknown, origin = 'null'): void {
  const frame = panelFrame();
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data, origin, source: frame.contentWindow }),
    );
  });
}

beforeEach(() => {
  focus('s1');
});

afterEach(() => {
  cleanup();
  resetPanels();
  setPanelActionSender(null);
  vi.restoreAllMocks();
});

describe('html panel cage', () => {
  it('loads the markup through srcdoc in a scripts-only sandbox', () => {
    render(<HtmlPanel panelId="widget" sid="s1" content={{ html: MARKUP }} />);
    const frame = panelFrame();

    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(HTML_SANDBOX).toBe('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame.getAttribute('src')).toBeNull();
    expect(frame.getAttribute('srcdoc')).toContain(MARKUP);
  });

  it('keeps the old runtime name for panels stored before the rename', () => {
    const doc = srcdocFor('<p>model</p>');
    expect(doc).toContain('window.cockpit = api;');
    expect(doc).toContain("new CustomEvent('cockpit:init'");
    expect(doc.indexOf('window.cockpit = api;')).toBeLessThan(doc.indexOf('<p>model</p>'));
  });

  it('parses the CSP before any model markup', () => {
    const doc = srcdocFor('<p>model</p>');
    expect(HTML_CSP).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;",
    );
    expect(doc.indexOf(HTML_CSP)).toBeGreaterThan(-1);
    expect(doc.indexOf(HTML_CSP)).toBeLessThan(doc.indexOf('<p>model</p>'));
    expect(doc.startsWith('<!doctype html>')).toBe(true);
  });

  it('renders malformed markup without breaking the panel', () => {
    render(<HtmlPanel panelId="broken" sid="s1" content={{ html: '<div><b>unclosed<<<' }} />);
    expect(panelFrame().getAttribute('srcdoc')).toContain('<div><b>unclosed');
  });

  it('reports content that is not an html payload', () => {
    render(<HtmlPanel panelId="wrong" sid="s1" content={{ markdown: '# no' }} />);
    expect(screen.getByTestId('panel-invalid').textContent).toContain('invalid html content');
  });
});

describe('html panel bridge', () => {
  it('clamps every height to the contract window', () => {
    expect(clampHeight(10)).toBe(HEIGHT_MIN);
    expect(clampHeight(400)).toBe(400);
    expect(clampHeight(9000)).toBe(HEIGHT_MAX);
    expect(clampHeight(Number.NaN)).toBe(HEIGHT_MIN);
    expect(clampHeight(320.6)).toBe(321);
  });

  it('accepts only the opaque origin of the window it created', () => {
    const mine = {} as Window;
    const other = {} as Window;
    const resize = { type: 'augdeck:resize', height: 200 };
    const event = (data: unknown, source: Window, origin = 'null'): MessageEvent =>
      ({ data, source, origin }) as MessageEvent;

    expect(frameMessage(event(resize, mine), mine)).toEqual(resize);
    expect(frameMessage(event(resize, other), mine)).toBeNull();
    expect(frameMessage(event(resize, mine, 'http://127.0.0.1:5173'), mine)).toBeNull();
    expect(frameMessage(event(resize, mine), null)).toBeNull();
    expect(frameMessage(event({ type: 'augdeck:evil' }, mine), mine)).toBeNull();
    expect(frameMessage(event({ type: 'augdeck:resize' }, mine), mine)).toBeNull();
    expect(frameMessage(event('not an object', mine), mine)).toBeNull();
    expect(
      frameMessage(event({ type: 'augdeck:action', action: '', payload: 1 }, mine), mine),
    ).toBeNull();
  });

  it('resizes the frame within the clamp', () => {
    render(<HtmlPanel panelId="widget" sid="s1" content={{ html: MARKUP }} />);

    postFromFrame({ type: 'augdeck:resize', height: 420 });
    expect(panelFrame().style.height).toBe('420px');

    postFromFrame({ type: 'augdeck:resize', height: 9000 });
    expect(panelFrame().style.height).toBe(`${HEIGHT_MAX}px`);

    postFromFrame({ type: 'augdeck:resize', height: 1 });
    expect(panelFrame().style.height).toBe(`${HEIGHT_MIN}px`);
  });

  it('ignores a message that did not come from its own frame', () => {
    render(<HtmlPanel panelId="widget" sid="s1" content={{ html: MARKUP }} />);
    const seen: ServerData['panel.action'][] = [];
    setPanelActionSender((data) => seen.push(data));

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'augdeck:action', action: 'run', payload: null },
          origin: 'null',
          source: window,
        }),
      );
    });
    postFromFrame({ type: 'augdeck:resize', height: 300 }, 'http://evil.example');

    expect(seen).toEqual([]);
    expect(panelFrame().style.height).toBe(`${HEIGHT_MIN}px`);
  });

  it('turns a widget request into the panel.action shape', () => {
    render(<HtmlPanel panelId="widget" sid="s1" content={{ html: MARKUP }} />);
    const seen: ServerData['panel.action'][] = [];
    setPanelActionSender((data) => seen.push(data));

    postFromFrame({ type: 'augdeck:action', action: 'run', payload: { n: 1 } });

    expect(seen).toEqual([{ panelId: 'widget', sid: 's1', action: 'run', payload: { n: 1 } }]);
  });

  it('hands the panel identity to the frame once it loads', () => {
    render(<HtmlPanel panelId="widget" sid="s1" content={{ html: MARKUP }} />);
    const frame = panelFrame();
    const post = vi.fn();
    Object.defineProperty(frame, 'contentWindow', {
      configurable: true,
      value: { postMessage: post },
    });

    fireEvent.load(frame);

    expect(post).toHaveBeenCalledWith(
      { type: 'augdeck:init', props: { panelId: 'widget', sid: 's1' } },
      '*',
    );
  });
});

describe('html panel lifecycle', () => {
  it('keeps no iframe in the DOM while every html panel is hidden', () => {
    const hidden = [1, 2, 3, 4, 5].map((n) =>
      makePanel({ panelId: `w${n}`, sid: 's2', kind: 'html', content: { html: MARKUP } }),
    );
    setPanels(hidden, 's1');
    const view = renderHost();

    expect(view.container.querySelectorAll('iframe')).toHaveLength(0);
    expect(screen.getByTestId('panel-host-empty')).toBeTruthy();
  });

  it('drops the iframe when another panel takes the tab', () => {
    setPanels(
      [
        makePanel({ panelId: 'w1', sid: 's1', kind: 'html', content: { html: MARKUP } }),
        makePanel({ panelId: 'md', sid: 's1', kind: 'markdown', content: '# hi' }),
      ],
      's1',
    );
    const view = renderHost();
    expect(view.container.querySelectorAll('iframe')).toHaveLength(1);

    fireEvent.click(screen.getByText('md'));
    expect(view.container.querySelectorAll('iframe')).toHaveLength(0);
  });
});
