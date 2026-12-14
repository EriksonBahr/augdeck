import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import htmUmd from 'virtual:frame-htm';
import preactUmd from 'virtual:frame-preact';
import hooksUmd from 'virtual:frame-preact-hooks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState, ServerData, ServerMessage } from '@augdeck/shared';
import {
  APP_HOOKS,
  APP_RUNTIME,
  APP_SANDBOX,
  AppPanel,
  appSrcdoc,
  RUNTIME_BYTES,
  RUNTIME_PARTS,
} from '../../src/panels/kinds/app';
import { HTML_CSP, setPanelActionSender } from '../../src/panels/kinds/html';
import { panelKey, useAugDeckStore } from '../../src/state';
import { makePanel, renderHost, resetPanels, setPanels } from './harness';

const VIEW = 'augdeck.view(function (s) { return html`<b>${s.done}</b>`; });';

function appPanel(state: AppState) {
  return makePanel({ panelId: 'counter', sid: 's1', kind: 'app', content: { view: VIEW, state } });
}

function frameOf(): HTMLIFrameElement {
  return screen.getByTestId('panel-app') as HTMLIFrameElement;
}

/** Replaces the frame's window with a spy: jsdom never loads a `srcdoc`, so nothing runs in it. */
function stubFrameWindow(frame: HTMLIFrameElement) {
  const postMessage = vi.fn();
  Object.defineProperty(frame, 'contentWindow', { configurable: true, value: { postMessage } });
  fireEvent.load(frame);
  return postMessage;
}

function stateArrived(sid: string, panelId: string, state: AppState): void {
  const message: ServerMessage = {
    v: 1,
    seq: 7,
    ts: 1_754_150_400_000,
    t: 'panel.state',
    data: { sid, panelId, state },
  };
  act(() => useAugDeckStore.getState().apply(message));
}

/* ------------------------- the runtime, actually running ------------------------- */

interface Frame {
  readonly root: HTMLElement;
  readonly posts: unknown[];
  post(message: unknown): void;
}

const listeners: Array<[string, EventListenerOrEventListenerObject]> = [];

/** A classic inline script: no CommonJS wrapper and no AMD, exactly what the frame provides. */
function classicScript(source: string): void {
  new Function('module', 'exports', 'define', source).call(
    globalThis,
    undefined,
    undefined,
    undefined,
  );
}

/**
 * jsdom does not execute a sandboxed `srcdoc`, so the frame's own runtime is exercised here the
 * only way that proves anything: the very bytes that ship in the document -- the vendored preact
 * and htm builds and the shim source -- evaluated as the frame would evaluate them.
 */
function runFrame(view: string, state: AppState): Frame {
  const global = globalThis as unknown as Record<string, unknown>;
  global['__augdeckState'] = state;
  document.body.innerHTML = '<div id="augdeck-root"></div>';
  classicScript(preactUmd);
  classicScript(hooksUmd);
  classicScript(htmUmd);
  expect(typeof global['preact']).toBe('object');
  expect(typeof global['preactHooks']).toBe('object');
  expect(typeof global['htm']).toBe('function');

  const posts: unknown[] = [];
  vi.spyOn(window, 'postMessage').mockImplementation(((message: unknown) => {
    posts.push(message);
  }) as typeof window.postMessage);
  const add = window.addEventListener.bind(window);
  const addSpy = vi
    .spyOn(window, 'addEventListener')
    .mockImplementation(((type: string, fn: EventListener, options?: unknown) => {
      listeners.push([type, fn]);
      add(type, fn, options as AddEventListenerOptions);
    }) as typeof window.addEventListener);

  new Function(APP_RUNTIME)();
  addSpy.mockRestore();
  new Function(view)();

  return {
    get root(): HTMLElement {
      return document.getElementById('augdeck-root') as HTMLElement;
    },
    posts,
    post: (message) => {
      const event = new MessageEvent('message', { data: message, origin: 'null' });
      Object.defineProperty(event, 'source', { value: window });
      window.dispatchEvent(event);
    },
  };
}

beforeEach(() => {
  act(() => useAugDeckStore.setState({ focusedSid: 's1' }));
});

afterEach(() => {
  cleanup();
  resetPanels();
  setPanelActionSender(null);
  for (const [type, fn] of listeners.splice(0)) window.removeEventListener(type, fn);
  vi.restoreAllMocks();
});

describe('app panel cage', () => {
  it('mounts the view in a scripts-only sandbox with no src', () => {
    render(<AppPanel panelId="counter" sid="s1" content={{ view: VIEW, state: { done: 1 } }} />);
    const frame = frameOf();

    expect(frame.tagName).toBe('IFRAME');
    expect(APP_SANDBOX).toBe('allow-scripts');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame.getAttribute('src')).toBeNull();
    expect(frame.getAttribute('srcdoc')).toContain(VIEW);
  });

  it('lets long words break in the view, so a table or a row fits a narrow dock', () => {
    render(<AppPanel panelId="counter" sid="s1" content={{ view: VIEW, state: { done: 1 } }} />);
    expect(frameOf().getAttribute('srcdoc')).toContain('#augdeck-root{padding:8px;overflow-wrap:anywhere}');
  });

  it('reports content that is not an app payload', () => {
    render(<AppPanel panelId="wrong" sid="s1" content={{ html: '<p>no</p>' }} />);
    expect(screen.getByTestId('panel-invalid').textContent).toContain('invalid app content');
  });

  it('ships its runtime inside the document, so the frame asks the network for nothing', () => {
    const doc = appSrcdoc(VIEW, { done: 1 });

    // The cage is the F17 one, untouched.
    expect(doc).toContain(HTML_CSP);
    expect(HTML_CSP).toContain("default-src 'none'");
    expect(HTML_CSP).not.toContain('unsafe-eval');
    expect(doc.indexOf(HTML_CSP)).toBeLessThan(doc.indexOf(VIEW));

    // Nothing to fetch: no external script, no stylesheet, not even a source map.
    expect(doc).not.toMatch(/<script[^>]+src=/i);
    expect(doc).not.toMatch(/<link\b/i);
    expect(doc).not.toContain('sourceMappingURL');
    // preact, its hooks and htm are in the document as text, not as a reference to one.
    expect(doc).toContain('self.preact=');
    expect(doc).toContain('preactHooks=');
    expect(doc).toContain('.htm=');
    // Hooks read `preact` off the global, so a later hooks bundle would find nothing.
    expect(doc.indexOf('self.preact=')).toBeLessThan(doc.indexOf('preactHooks='));
  });

  it('accounts for every byte of runtime it ships (C3 3.2.0)', () => {
    const { preact, hooks, htm, shim } = RUNTIME_PARTS;
    expect(RUNTIME_BYTES).toBe(preact + hooks + htm + shim);
    for (const part of Object.values(RUNTIME_PARTS)) expect(part).toBeGreaterThan(0);
    expect(RUNTIME_BYTES).toBeLessThan(24 * 1024);
  });

  it('escapes a closing script tag hidden in the view', () => {
    const doc = appSrcdoc('var s = "</script><img>";', {});
    expect(doc).toContain('<\\/script>');
    expect(doc).not.toContain('</script><img>');
  });

  it('keeps a `<` in the state out of the parser', () => {
    const doc = appSrcdoc(VIEW, { note: '</script><b>' });
    expect(doc).toContain('\\u003c/script');
  });
});

describe('app panel state (C1 2.3.0)', () => {
  it('keeps the merged state and the view in the store', () => {
    setPanels([appPanel({ done: 1, note: 'keep' })], 's1');
    stateArrived('s1', 'counter', { done: 9 });

    expect(useAugDeckStore.getState().panels.get(panelKey('s1', 'counter'))?.content).toEqual({
      view: VIEW,
      state: { done: 9 },
    });
  });

  it('leaves a panel of another kind alone', () => {
    setPanels([makePanel({ panelId: 'prose', sid: 's1', kind: 'markdown', content: '# hi' })], 's1');
    stateArrived('s1', 'prose', { done: 9 });

    expect(useAugDeckStore.getState().panels.get(panelKey('s1', 'prose'))?.content).toBe('# hi');
  });

  it('sends the new state to the very same iframe, without rebuilding it', () => {
    setPanels([appPanel({ done: 1 })], 's1');
    renderHost();
    const frame = frameOf();
    const srcdoc = frame.getAttribute('srcdoc');
    const postMessage = stubFrameWindow(frame);
    postMessage.mockClear();

    stateArrived('s1', 'counter', { done: 9 });

    // Same DOM node, same document: only data crossed the boundary.
    expect(frameOf()).toBe(frame);
    expect(frameOf().getAttribute('srcdoc')).toBe(srcdoc);
    expect(postMessage).toHaveBeenCalledWith({ type: 'augdeck:state', state: { done: 9 } }, '*');
  });

  it('hands the frame its identity and its state on load', () => {
    setPanels([appPanel({ done: 4 })], 's1');
    renderHost();
    const postMessage = stubFrameWindow(frameOf());

    expect(postMessage).toHaveBeenCalledWith(
      { type: 'augdeck:init', props: { panelId: 'counter', sid: 's1' } },
      '*',
    );
    expect(postMessage).toHaveBeenCalledWith({ type: 'augdeck:state', state: { done: 4 } }, '*');
  });
});

describe('app panel frame runtime', () => {
  it('answers a view stored before the rename, which calls the runtime cockpit', () => {
    const frame = runFrame(
      'cockpit.view(function (s) { return html`<b>${s.done + cockpit.state.done}</b>`; });',
      { done: 2 },
    );
    expect(frame.root.innerHTML).toContain('<b>4</b>');
  });

  it('gives the view html, augdeck.view, augdeck.state and augdeck.action', () => {
    const frame = runFrame(
      'augdeck.view(function (s) { return html`<b onClick=${function () { ' +
        'augdeck.action("bump", { n: augdeck.state.done }); }}>${s.done}</b>`; });',
      { done: 1 },
    );
    expect(frame.root.innerHTML).toContain('<b>1</b>');

    // The update is data, not a new document: the view function is never re-sent.
    frame.post({ type: 'augdeck:state', state: { done: 9 } });
    expect(frame.root.innerHTML).toContain('<b>9</b>');

    (frame.root.querySelector('b') as HTMLElement).click();
    expect(frame.posts).toContainEqual({
      type: 'augdeck:action',
      action: 'bump',
      payload: { n: 9 },
    });
  });

  it('tolerates a state field the view has never seen', () => {
    const frame = runFrame(VIEW, { done: 1 });
    frame.post({ type: 'augdeck:state', state: { done: 2, futureField: [1, 2, 3] } });
    expect(frame.root.innerHTML).toContain('<b>2</b>');
  });

  it('shows the exception and a way back instead of a blank rectangle', () => {
    const frame = runFrame('augdeck.view(function () { throw new Error("boom"); });', { done: 1 });

    const box = frame.root.querySelector('.augdeck-error');
    expect(box).not.toBeNull();
    expect(box?.textContent).toContain('view error');
    expect(box?.textContent).toContain('boom');
    expect((frame.root.textContent ?? '').trim().length).toBeGreaterThan(0);

    const button = box?.querySelector('button') as HTMLButtonElement;
    expect(button.textContent).toBe('Reload view');
    button.click();
    expect(frame.posts).toContainEqual({ type: 'augdeck:reload' });
  });

  it('keeps the view when the browser reports a ResizeObserver loop, and only then', () => {
    const frame = runFrame(VIEW, { done: 1 });

    window.dispatchEvent(
      new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }),
    );
    expect(frame.root.querySelector('.augdeck-error')).toBeNull();
    expect(frame.root.innerHTML).toContain('<b>1</b>');

    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    expect(frame.root.querySelector('.augdeck-error')?.textContent).toContain('Script error.');
  });

  it('recovers into a working render once the state stops breaking it', () => {
    const frame = runFrame(
      'augdeck.view(function (s) { if (s.done === undefined) throw new Error("no done"); ' +
        'return html`<b>${s.done}</b>`; });',
      {},
    );
    expect(frame.root.querySelector('.augdeck-error')).not.toBeNull();

    frame.post({ type: 'augdeck:state', state: { done: 5 } });
    expect(frame.root.innerHTML).toContain('<b>5</b>');
    expect(frame.root.querySelector('.augdeck-error')).toBeNull();
  });
});

describe('view-local state (C3 3.2.0)', () => {
  /** Opening a section is a look, not work: the state lives in the component, not in the model. */
  const DRILLDOWN = [
    'function Section(props) {',
    '  var open = useState(false);',
    '  return html`<div>',
    '    <button onClick=${function () { open[1](!open[0]); }}>toggle</button>',
    '    ${open[0] ? html`<p class="body">${props.text}</p>` : null}',
    '  </div>`;',
    '}',
    'augdeck.view(function (s) { return html`<${Section} text=${s.text} />`; });',
  ].join('\n');

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  it('gives the view the four hooks as globals', () => {
    runFrame(VIEW, { done: 1 });
    const global = globalThis as unknown as Record<string, unknown>;
    expect([...APP_HOOKS]).toEqual(['useState', 'useEffect', 'useMemo', 'useRef']);
    for (const name of APP_HOOKS) expect(typeof global[name]).toBe('function');
  });

  it('opens a section from a hook without anything leaving the frame', async () => {
    const frame = runFrame(DRILLDOWN, { text: 'the sample' });
    expect(frame.root.querySelector('.body')).toBeNull();

    (frame.root.querySelector('button') as HTMLElement).click();
    await settle();

    expect(frame.root.querySelector('.body')?.textContent).toBe('the sample');
    // Only the height ever crosses: no action, so the daemon and the model hear nothing.
    const escaped = frame.posts.filter(
      (post) => (post as { type: string }).type !== 'augdeck:resize',
    );
    expect(escaped).toEqual([]);
  });

  it('keeps the state when a patch redraws the panel around it', async () => {
    const frame = runFrame(DRILLDOWN, { text: 'first' });
    (frame.root.querySelector('button') as HTMLElement).click();
    await settle();

    frame.post({ type: 'augdeck:state', state: { text: 'second' } });
    expect(frame.root.querySelector('.body')?.textContent).toBe('second');
  });

  it('names the mistake when a hook is called in the augdeck.view function', () => {
    const frame = runFrame(
      'augdeck.view(function () { var s = useState(0); return html`<b>${s[0]}</b>`; });',
      {},
    );

    const box = frame.root.querySelector('.augdeck-error');
    expect(box).not.toBeNull();
    expect(box?.textContent).toContain('useState works only inside a component');
    expect(box?.textContent).toContain('augdeck.view');
    // Whatever else happens, the operator is never left with a blank rectangle.
    expect((frame.root.textContent ?? '').trim().length).toBeGreaterThan(0);
  });

  it('shows a re-render that fails after the render pass instead of the last good frame', () => {
    const frame = runFrame(VIEW, { done: 1 });
    const event = new Event('unhandledrejection') as Event & { reason?: unknown };
    event.reason = new Error('late boom');
    window.dispatchEvent(event);

    expect(frame.root.querySelector('.augdeck-error')?.textContent).toContain('late boom');
  });
});

describe('app panel reload', () => {
  it('replaces the frame when the error boundary asks for a fresh one', () => {
    setPanels([appPanel({ done: 1 })], 's1');
    renderHost();
    const frame = frameOf();
    const sender: ServerData['panel.action'][] = [];
    setPanelActionSender((data) => sender.push(data));

    act(() => {
      const event = new MessageEvent('message', { data: { type: 'augdeck:reload' }, origin: 'null' });
      Object.defineProperty(event, 'source', { value: frame.contentWindow });
      window.dispatchEvent(event);
    });

    expect(frameOf()).not.toBe(frame);
    expect(sender).toEqual([]);
  });
});

describe('esc from inside the frame (C6 4.1.0)', () => {
  it('hands the host an esc the view leaves alone, and keeps one the view handles', () => {
    const frame = runFrame(VIEW, { done: 1 });
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(frame.posts).toContainEqual({ type: 'augdeck:escape' });

    frame.posts.length = 0;
    const own = (event: Event): void => event.preventDefault();
    document.addEventListener('keydown', own);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    document.removeEventListener('keydown', own);
    expect(frame.posts).not.toContainEqual({ type: 'augdeck:escape' });
  });

  it('replays the esc from the frame element, so it bubbles to the window', () => {
    setPanels([appPanel({ done: 1 })], 's1');
    renderHost();
    const frame = frameOf();
    const heard: EventTarget[] = [];
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') heard.push(event.target as EventTarget);
    };
    window.addEventListener('keydown', onKey);
    act(() => {
      const event = new MessageEvent('message', { data: { type: 'augdeck:escape' }, origin: 'null' });
      Object.defineProperty(event, 'source', { value: frame.contentWindow });
      window.dispatchEvent(event);
    });
    window.removeEventListener('keydown', onKey);
    expect(heard).toEqual([frame]);
    expect(frameOf()).toBe(frame);
  });
});
