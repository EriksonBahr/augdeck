import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEADER_WINDOW_MS } from '@augdeck/shared';
import { defaultKeybindings, resolveKeybindings } from '../../src/keys/bindings';
import { chordFromEvent, normalizeChord } from '../../src/keys/chord';
import { createLeaderEngine, type LeaderEngine } from '../../src/keys/leader';

function key(init: KeyboardEventInit & { key: string }): KeyboardEvent {
  return new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
}

let live: LeaderEngine | null = null;

function setup(keys = defaultKeybindings()) {
  const ran: string[] = [];
  const opens: boolean[] = [];
  const engine = createLeaderEngine({
    target: document,
    keys: () => keys,
    run: (id) => ran.push(id),
    onOpenChange: (open) => opens.push(open),
  });
  live = engine;
  return { engine, ran, opens };
}

describe('chord', () => {
  it('normalizes events and written chords the same way', () => {
    expect(chordFromEvent(key({ key: ' ', ctrlKey: true }))).toBe('ctrl+space');
    expect(chordFromEvent(key({ key: 'Escape' }))).toBe('esc');
    expect(chordFromEvent(key({ key: 'Tab', ctrlKey: true, shiftKey: true }))).toBe(
      'ctrl+shift+tab',
    );
    expect(normalizeChord('Ctrl+Space')).toBe('ctrl+space');
    expect(normalizeChord('cmd+K')).toBe('meta+k');
    expect(normalizeChord('')).toBeNull();
  });
});

describe('leader engine', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    live?.dispose();
    live = null;
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('opens on the leader, runs the next key, then closes', () => {
    const { engine, ran, opens } = setup();
    document.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    expect(engine.isOpen()).toBe(true);

    document.dispatchEvent(key({ key: '2' }));
    expect(ran).toEqual(['tab.goto.2']);
    expect(engine.isOpen()).toBe(false);
    expect(opens).toEqual([true, false]);
  });

  it('consumes the leader before the focused content sees it', () => {
    const { engine } = setup();
    const terminal = document.createElement('div');
    document.body.append(terminal);
    const seen = vi.fn();
    terminal.addEventListener('keydown', seen, true);
    terminal.addEventListener('keydown', seen);

    const event = key({ key: ' ', ctrlKey: true });
    terminal.dispatchEvent(event);

    expect(seen).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);

    engine.cancel();
    const bare = key({ key: 'a' });
    terminal.dispatchEvent(bare);
    expect(seen).toHaveBeenCalled();
    expect(bare.defaultPrevented).toBe(false);
  });

  it('closes on the 1500ms timeout without running anything', () => {
    const { engine, ran } = setup();
    document.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    vi.advanceTimersByTime(LEADER_WINDOW_MS - 1);
    expect(engine.isOpen()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(engine.isOpen()).toBe(false);
    expect(ran).toEqual([]);
  });

  it('esc cancels and an unbound key just closes', () => {
    const { engine, ran } = setup();
    document.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    document.dispatchEvent(key({ key: 'Escape' }));
    expect(engine.isOpen()).toBe(false);
    expect(ran).toEqual([]);

    document.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    document.dispatchEvent(key({ key: 'q' }));
    expect(engine.isOpen()).toBe(false);
    expect(ran).toEqual([]);
  });

  it('ignores modifier-only keydowns while the window is open', () => {
    const { engine } = setup();
    document.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    document.dispatchEvent(key({ key: 'Shift', shiftKey: true }));
    expect(engine.isOpen()).toBe(true);
  });

  it('runs direct chords without the leader and leaves other keys alone', () => {
    const { engine, ran } = setup();
    const event = key({ key: 'Tab', ctrlKey: true });
    document.dispatchEvent(event);
    expect(ran).toEqual(['tab.mru.next']);
    expect(event.defaultPrevented).toBe(true);

    document.dispatchEvent(key({ key: 'Tab', ctrlKey: true, shiftKey: true }));
    expect(ran).toEqual(['tab.mru.next', 'tab.mru.prev']);

    const plain = key({ key: 'x' });
    document.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
  });

  it('honours keybindings.json overrides', () => {
    const keys = resolveKeybindings({ leader: 'ctrl+b', bindings: { 'toggle.zen': 'q' } });
    const { engine, ran } = setup(keys);

    document.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    expect(engine.isOpen()).toBe(false);

    document.dispatchEvent(key({ key: 'b', ctrlKey: true }));
    expect(engine.isOpen()).toBe(true);
    document.dispatchEvent(key({ key: 'q' }));
    expect(ran).toEqual(['toggle.zen']);

    document.dispatchEvent(key({ key: 'b', ctrlKey: true }));
    document.dispatchEvent(key({ key: 'z' }));
    expect(ran).toEqual(['toggle.zen']);
  });

  it('leaves bare direct chords to typing targets but keeps the leader global', () => {
    const keys = { ...defaultKeybindings(), direct: { f2: 'palette.open' } };
    const { engine, ran } = setup(keys);
    const input = document.createElement('input');
    document.body.append(input);

    input.dispatchEvent(key({ key: 'F2' }));
    expect(ran).toEqual([]);
    document.dispatchEvent(key({ key: 'F2' }));
    expect(ran).toEqual(['palette.open']);

    input.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    expect(engine.isOpen()).toBe(true);
    input.dispatchEvent(key({ key: 't' }));
    expect(ran).toEqual(['palette.open', 'session.new']);
  });

  it('stops handling once disposed', () => {
    const { engine, ran } = setup();
    engine.dispose();
    document.dispatchEvent(key({ key: ' ', ctrlKey: true }));
    document.dispatchEvent(key({ key: '1' }));
    expect(ran).toEqual([]);
  });
});
