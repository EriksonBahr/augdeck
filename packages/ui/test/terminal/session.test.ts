import './harness';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import { TerminalSession } from '../../src/terminal/session';
import { attached, ptyData, ptyGap, ptySnapshot, spyActions, tick, type ActionSpies } from './harness';

let spies: ActionSpies;
let warn: ReturnType<typeof vi.spyOn>;
let host: HTMLDivElement;
let session: TerminalSession;

function flush(term: Terminal): Promise<void> {
  return new Promise((resolve) => term.write('', () => resolve()));
}

function screen(term: Terminal): string[] {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < term.rows; i += 1) {
    lines.push(buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? '');
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

beforeEach(async () => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  spies = spyActions();
  host = document.createElement('div');
  document.body.appendChild(host);
  session = new TerminalSession({ host, sid: 's1', isFocusedView: () => true });
  await tick();
});

afterEach(() => {
  session.dispose();
  host.remove();
  vi.restoreAllMocks();
});

describe('terminal session', () => {
  it('attaches with its own geometry and adopts the daemon answer', () => {
    session.attach();
    expect(spies.attach).toHaveBeenCalledWith('s1', { cols: session.term.cols, rows: session.term.rows });

    attached('s1', '', 100, 30);
    expect(session.term.cols).toBe(100);
    expect(session.term.rows).toBe(30);
    // Adopting the daemon geometry must not echo a resize back.
    expect(spies.resize).not.toHaveBeenCalled();
  });

  it('re-fits after the answer when the host changed size while attaching', () => {
    session.attach();
    const fit = (session as unknown as { mount: { fit: { fit: () => void } } }).mount.fit;
    vi.spyOn(fit, 'fit').mockImplementation(() => session.term.resize(70, 20));

    attached('s1', '', 100, 30);
    expect(session.term.cols).toBe(70);
    expect(spies.resize).toHaveBeenCalledWith('s1', { cols: 70, rows: 20 });
  });

  it('leaves an unfocused view on the daemon geometry after the answer', async () => {
    const blurred = new TerminalSession({ host, sid: 's2', isFocusedView: () => false });
    await tick();
    try {
      blurred.attach();
      const fit = (blurred as unknown as { mount: { fit: { fit: () => void } } }).mount.fit;
      const spy = vi.spyOn(fit, 'fit');
      attached('s2', '', 100, 30);
      expect(spy).not.toHaveBeenCalled();
      expect(blurred.term.cols).toBe(100);
      expect(spies.resize).not.toHaveBeenCalled();
    } finally {
      blurred.dispose();
    }
  });

  it('writes the attach snapshot and then the live frames', async () => {
    session.attach();
    attached('s1', 'alpha');
    ptyData('s1', ' beta');
    await flush(session.term);

    expect(screen(session.term)).toEqual(['alpha beta']);
  });

  it('replays the daemon snapshot on gap and on re-attach', async () => {
    session.attach();
    attached('s1', 'alpha beta');
    await flush(session.term);

    ptyGap('s1');
    await flush(session.term);
    expect(screen(session.term)).toEqual([]);

    ptySnapshot('s1', 'alpha beta');
    await flush(session.term);
    expect(screen(session.term)).toEqual(['alpha beta']);
  });

  it('forwards keystrokes as pty.input', () => {
    session.attach();
    attached('s1', '');
    session.term.input('x');
    expect(spies.input).toHaveBeenCalledWith('s1', 'x');
  });

  it('sends alt+arrows as the word motions shells bind', () => {
    session.attach();
    attached('s1', '');
    const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
    const press = (key: string): void => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true }));
    };

    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64');
    press('ArrowLeft');
    press('ArrowRight');
    press('ArrowUp');
    press('ArrowDown');
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    press('ArrowLeft');
    press('ArrowRight');

    expect(spies.input.mock.calls).toEqual([
      ['s1', '\x1b[1;5D'],
      ['s1', '\x1b[1;5C'],
      ['s1', '\x1b[1;5A'],
      ['s1', '\x1b[1;5B'],
      ['s1', '\x1bb'],
      ['s1', '\x1bf'],
    ]);
  });

  it('sends pty.resize only while attached and focused', () => {
    session.term.resize(90, 20);
    expect(spies.resize).not.toHaveBeenCalled();

    session.attach();
    attached('s1', '', 90, 20);
    session.term.resize(80, 24);
    expect(spies.resize).toHaveBeenCalledWith('s1', { cols: 80, rows: 24 });
  });

  it('keeps unfocused views out of the pty geometry until they take the focus', async () => {
    const blurred = new TerminalSession({ host, sid: 's2', isFocusedView: () => false });
    await tick();
    try {
      blurred.attach();
      attached('s2', '', 80, 24);
      blurred.term.resize(70, 20);
      expect(spies.resize).not.toHaveBeenCalled();

      window.dispatchEvent(new Event('focus'));
      expect(spies.resize).toHaveBeenCalledWith('s2', { cols: 70, rows: 20 });
    } finally {
      blurred.dispose();
    }
  });

  it('detaches and tears the renderer down on dispose', () => {
    session.attach();
    attached('s1', 'alpha');
    session.dispose();

    expect(spies.detach).toHaveBeenCalledWith('s1');
    expect(host.querySelector('.xterm')).toBeNull();
    // Late frames for a disposed session are dropped instead of writing into a dead terminal.
    expect(() => ptyData('s1', 'late')).not.toThrow();
  });

  it('restores an identical screen when the tab comes back', async () => {
    session.attach();
    attached('s1', 'alpha');
    ptyData('s1', ' beta');
    await flush(session.term);
    const before = screen(session.term);
    expect(before).toEqual(['alpha beta']);

    session.dispose();
    session = new TerminalSession({ host, sid: 's1', isFocusedView: () => true });
    await tick();
    session.attach();
    // What the daemon replays from its headless mirror on the second attach.
    attached('s1', 'alpha beta');
    await flush(session.term);

    expect(screen(session.term)).toEqual(before);
  });

  it('falls back to the dom renderer when webgl is unavailable', () => {
    expect(session.renderer).toBe('dom');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('webgl'), expect.anything());
  });
});
