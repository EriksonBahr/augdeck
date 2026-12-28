import '../terminal/harness';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import type { GlossaryTerm } from '@augdeck/shared';
import { attachGlossary } from '../../src/glossary';
import { useAugDeckStore } from '../../src/state';
import { TerminalHost } from '../../src/terminal/TerminalHost';
import { mountXterm, type XtermMount } from '../../src/terminal/xterm';
import { spyActions } from '../terminal/harness';

const CELL = { width: 10, height: 20 };
const gap: GlossaryTerm = { term: 'gap 1', meaning: 'The login retries <b>without</b> a limit.' };
const phase: GlossaryTerm = { term: 'phase 2', meaning: 'Moving the cache to disk.' };

let frames: FrameRequestCallback[];
let host: HTMLDivElement;
let mount: XtermMount;
let term: Terminal;
let dispose: () => void;

/** One animation frame: xterm renders and reports the rows it drew. */
function frame(): void {
  const due = frames;
  frames = [];
  for (const callback of due) callback(0);
}

function write(data: string): void {
  term.write(data);
  vi.advanceTimersByTime(0);
  frame();
}

const at = (row: number, text: string): string => `\x1b[${row + 1};1H\x1b[2K${text}`;

function declare(sid: string, ...terms: GlossaryTerm[]): void {
  useAugDeckStore.setState((s) => ({ glossaries: new Map(s.glossaries).set(sid, terms) }));
  frame();
}

const marks = (): HTMLElement[] => screen.queryAllByTestId('glossary-mark');

/** `term@row:col+width`, back from the percentages a mark is placed by. */
function placed(): string[] {
  return marks()
    .map((el) => {
      const cells = (value: string, count: number): number =>
        Math.round((Number.parseFloat(value) / 100) * count * 1000) / 1000;
      const { left, top, width } = el.style;
      return `${el.dataset['term']}@${cells(top, term.rows)}:${cells(left, term.cols)}+${cells(width, term.cols)}`;
    })
    .sort();
}

function point(row: number, col: number, init: MouseEventInit = {}): void {
  fireEvent.mouseMove(term.element as HTMLElement, {
    clientX: (col + 0.5) * CELL.width,
    clientY: (row + 0.5) * CELL.height,
    ...init,
  });
}

const tooltip = (): HTMLElement | null => screen.queryByTestId('glossary-tooltip');

function rest(row: number, col: number): void {
  point(row, col);
  vi.advanceTimersByTime(150);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // The layout jsdom has not: xterm measures its cell, the pointer is read against the screen.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(CELL.width * 32);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(CELL.height);
  useAugDeckStore.getState().reset();

  host = document.createElement('div');
  document.body.append(host);
  mount = mountXterm(host);
  term = mount.term;
  term.resize(80, 50);
  const area = term.element?.querySelector('.xterm-screen') as HTMLElement;
  vi.spyOn(area, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, term.cols * CELL.width, term.rows * CELL.height),
  );
  vi.advanceTimersByTime(0);
  frame();
  dispose = attachGlossary(term, 's1');
});

afterEach(() => {
  dispose();
  cleanup();
  mount.dispose();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('F49 · marks', () => {
  it('follow the list of this session', () => {
    write(at(3, 'gap 1 before phase 2'));
    expect(marks()).toHaveLength(0);

    declare('other', gap);
    expect(marks()).toHaveLength(0);

    declare('s1', gap);
    expect(placed()).toEqual(['gap 1@3:0+5']);

    declare('s1', gap, phase);
    expect(placed()).toEqual(['gap 1@3:0+5', 'phase 2@3:13+7']);

    useAugDeckStore.setState({ glossaries: new Map() });
    expect(marks()).toHaveLength(0);
  });

  it('follow the rows', () => {
    declare('s1', gap);
    write(at(3, 'gap 1') + at(9, 'and gap 1'));
    expect(placed()).toEqual(['gap 1@3:0+5', 'gap 1@9:4+5']);

    write(at(3, 'done'));
    expect(placed()).toEqual(['gap 1@9:4+5']);
  });

  it('land on the cells of the label, a wide character before it included', () => {
    declare('s1', gap);
    write(at(3, '日本 gap 1'));
    expect(placed()).toEqual(['gap 1@3:5+5']);
  });

  it('cover both parts of a label a wrap or a printed break splits', () => {
    declare('s1', gap);
    write(at(3, 'x'.repeat(76) + ' gap 1 soft') + at(7, 'closes the gap\r\n  1 first'));
    expect(term.buffer.active.getLine(4)?.isWrapped).toBe(true);
    expect(term.buffer.active.getLine(8)?.isWrapped).toBe(false);
    expect(placed()).toEqual(['gap 1@3:77+3', 'gap 1@4:0+2', 'gap 1@7:11+3', 'gap 1@8:2+1']);
  });

  it('join a wide character that a soft wrap pushed to the next row', () => {
    declare('s1', { term: '第一', meaning: 'x' });
    write(at(3, `${'x'.repeat(76)} 第一`));
    expect(placed()).toEqual(['第一@3:77+2', '第一@4:0+2']);
  });

  it('show on the alternate buffer', () => {
    declare('s1', gap);
    write(`\x1b[?1049h${at(3, 'gap 1')}`);
    expect(term.buffer.active.type).toBe('alternate');
    expect(placed()).toEqual(['gap 1@3:0+5']);

    write('\x1b[?1049l');
    expect(marks()).toHaveLength(0);
  });

  it('move with a scroll and with a resize', () => {
    declare('s1', gap);
    write(at(10, 'gap 1') + at(49, '\n\n\n'));
    expect(placed()).toEqual(['gap 1@7:0+5']);

    term.scrollLines(-2);
    frame();
    expect(term.buffer.active.viewportY).toBe(1);
    expect(placed()).toEqual(['gap 1@9:0+5']);

    term.scrollToBottom();
    frame();
    const [wide] = marks().map((el) => el.style.width);
    term.resize(40, 50);
    frame();
    expect(placed()).toEqual(['gap 1@7:0+5']);
    expect(marks()[0].style.width).not.toBe(wide);
  });
});

describe('F49 · cost', () => {
  it('reads only the rows a render reported and keeps the marks of the others', () => {
    declare('s1', gap, phase);
    write(at(3, 'gap 1') + at(38, 'the gap') + at(39, '1 and phase 2') + at(41, 'phase 2') + at(40, 'working'));
    const before = new Map(marks().map((el) => [`${el.dataset['term']} ${el.style.top}`, el]));
    expect(before.size).toBe(5);

    const getLine = vi.spyOn(term.buffer.active, 'getLine');
    const reported: unknown[] = [];
    term.onRender((range) => reported.push(range));
    write(`${at(41, 'phase 3')}${at(40, 'working.')}`);

    expect(reported).toEqual([{ start: 40, end: 41 }]);
    expect(getLine.mock.calls.map(([y]) => y)).toEqual([40, 41]);
    expect(placed()).toEqual(['gap 1@38:4+3', 'gap 1@39:0+1', 'gap 1@3:0+5', 'phase 2@39:6+7']);
    for (const el of marks()) expect(before.get(`${el.dataset['term']} ${el.style.top}`)).toBe(el);
  });

  it('listens to nothing until the session has a term, and stops when it has none', () => {
    const element = term.element as HTMLElement;
    const added = [vi.spyOn(element, 'addEventListener'), vi.spyOn(window, 'addEventListener')];
    const getters = term as unknown as Record<string, unknown>;
    const events = ['onRender', 'onScroll', 'onResize'].map((name) => vi.spyOn(getters, name, 'get'));
    const registered = (): number[] => [...added, ...events].map((spy) => spy.mock.calls.length);
    const getLine = vi.spyOn(term.buffer.active, 'getLine');

    write(at(3, 'gap 1'));
    declare('other', gap);
    declare('s1');
    expect(registered()).toEqual([0, 0, 0, 0, 0]);
    expect(getLine).not.toHaveBeenCalled();

    declare('s1', gap);
    expect(registered()).toEqual([2, 1, 1, 1, 1]);
    expect(getLine).toHaveBeenCalled();

    useAugDeckStore.setState({ glossaries: new Map() });
    getLine.mockClear();
    write(at(3, 'gap 1 again'));
    rest(3, 1);
    expect(getLine).not.toHaveBeenCalled();
    expect(tooltip()).toBeNull();
  });
});

describe('F49 · tooltip', () => {
  beforeEach(() => {
    declare('s1', gap, phase);
    write(at(3, 'gap 1 before phase 2') + at(7, 'closes the gap\r\n  1 first') + at(49, '\n\n'));
    // The two line feeds moved every row up by two.
    expect(placed()).toEqual(['gap 1@1:0+5', 'gap 1@5:11+3', 'gap 1@6:2+1', 'phase 2@1:13+7']);
  });

  it('shows the term and its meaning as text once the pointer has rested on a mark', () => {
    point(1, 2);
    vi.advanceTimersByTime(149);
    expect(tooltip()).toBeNull();
    vi.advanceTimersByTime(1);

    expect(tooltip()?.getAttribute('role')).toBe('tooltip');
    expect([...(tooltip()?.children ?? [])].map((el) => el.textContent)).toEqual([gap.term, gap.meaning]);
    expect(tooltip()?.querySelector('b')).toBeNull();
  });

  it('opens the same meaning from both parts of a split label', () => {
    rest(5, 12);
    expect(tooltip()?.textContent).toContain(gap.meaning);
    rest(6, 2);
    expect(screen.getAllByTestId('glossary-tooltip')).toHaveLength(1);
    expect(tooltip()?.textContent).toContain(gap.meaning);
  });

  it('never opens for a pointer that passes, rests elsewhere or drags a selection', () => {
    point(1, 2);
    vi.advanceTimersByTime(100);
    rest(1, 8);
    rest(3, 2);
    expect(tooltip()).toBeNull();
    point(1, 2, { buttons: 1 });
    vi.advanceTimersByTime(150);
    expect(tooltip()).toBeNull();
  });

  it('stays while the pointer moves inside the mark and leaves with it', () => {
    rest(1, 2);
    point(1, 4);
    expect(tooltip()).not.toBeNull();
    point(1, 5);
    expect(tooltip()).toBeNull();

    rest(1, 14);
    expect(tooltip()?.textContent).toContain(phase.meaning);
    fireEvent.mouseLeave(term.element as HTMLElement);
    expect(tooltip()).toBeNull();
  });

  it('leaves on a key, even one the terminal stops', () => {
    const bubbled = vi.fn();
    host.addEventListener('keydown', bubbled);
    rest(1, 2);
    fireEvent.keyDown(term.textarea as HTMLElement, { key: 'ArrowUp', keyCode: 38 });
    expect(bubbled).not.toHaveBeenCalled();
    expect(tooltip()).toBeNull();
    // The next move on the same mark opens it again.
    rest(1, 3);
    expect(tooltip()).not.toBeNull();
  });

  it('leaves on a scroll, not on output that moves nothing in view', () => {
    term.scrollLines(-1);
    frame();
    rest(2, 2);
    write('\n');
    expect(tooltip()).not.toBeNull();
    term.scrollLines(-1);
    expect(tooltip()).toBeNull();
  });

  it('leaves when its row changes, not when the row is painted again as it was', () => {
    rest(1, 2);
    write(at(1, 'gap 1 before phase 2') + at(9, 'elsewhere'));
    expect(tooltip()).not.toBeNull();
    write(at(1, 'gap 1 before phase 3'));
    expect(tooltip()).toBeNull();
    expect(placed()).toContain('gap 1@1:0+5');
  });

  it('leaves with a new list and with the session', () => {
    rest(1, 2);
    declare('s1', { ...gap, meaning: 'Something else.' });
    expect(tooltip()).toBeNull();
    rest(1, 3);
    expect(tooltip()?.textContent).toContain('Something else.');
    useAugDeckStore.setState({ glossaries: new Map() });
    expect(tooltip()).toBeNull();
  });
});

describe('F49 · the terminal around the marks', () => {
  it('gets its events and keeps the focus', () => {
    declare('s1', gap);
    write(at(3, 'gap 1'));
    term.focus();
    const focused = document.activeElement;
    const moved = vi.fn((event: MouseEvent) => event.defaultPrevented);
    host.addEventListener('mousemove', moved);
    rest(3, 1);
    expect(tooltip()).not.toBeNull();
    expect(moved).toHaveReturnedWith(false);
    expect(document.activeElement).toBe(focused);

    const typed = vi.fn();
    term.onData(typed);
    fireEvent.keyDown(term.textarea as HTMLElement, { key: 'ArrowUp', keyCode: 38 });
    expect(typed).toHaveBeenCalledWith('\x1b[A');
  });

  it('has nothing left after dispose', () => {
    declare('s1', gap);
    write(at(3, 'gap 1'));
    rest(3, 1);
    const getLine = vi.spyOn(term.buffer.active, 'getLine');
    dispose();
    expect(host.querySelector('.glossary-marks')).toBeNull();
    expect(tooltip()).toBeNull();

    write(at(4, 'gap 1'));
    rest(4, 1);
    declare('s1', gap, phase);
    expect(getLine).not.toHaveBeenCalled();
    expect(host.querySelector('.glossary-marks')).toBeNull();
    expect(tooltip()).toBeNull();
  });

  it('is marked by the terminal of the open tab, for that tab alone', () => {
    spyActions();
    declare('s2', gap);
    const layers = (): number => document.querySelectorAll('.glossary-marks').length;
    const view = render(<TerminalHost sid="s2" />);
    vi.advanceTimersByTime(0);
    expect(layers()).toBe(1);
    view.rerender(<TerminalHost sid="s3" />);
    vi.advanceTimersByTime(0);
    expect(layers()).toBe(0);
  });
});
