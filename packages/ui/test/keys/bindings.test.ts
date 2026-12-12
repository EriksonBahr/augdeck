import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEADER_KEY } from '@augdeck/shared';
import { ACTION_IDS, createActionRegistry } from '../../src/keys/actions';
import {
  DEFAULT_LEADER_BINDINGS,
  chordFor,
  defaultKeybindings,
  resolveKeybindings,
} from '../../src/keys/bindings';

afterEach(() => vi.restoreAllMocks());

describe('default keybindings', () => {
  it('covers the C6 table exactly', () => {
    expect(defaultKeybindings().leader).toBe(LEADER_KEY);
    expect(DEFAULT_LEADER_BINDINGS).toEqual({
      '1': 'tab.goto.1',
      '2': 'tab.goto.2',
      '3': 'tab.goto.3',
      '4': 'tab.goto.4',
      '5': 'tab.goto.5',
      '6': 'tab.goto.6',
      '7': 'tab.goto.7',
      '8': 'tab.goto.8',
      '9': 'tab.goto.9',
      n: 'tab.next',
      p: 'tab.prev',
      space: 'tab.alternate',
      t: 'session.new',
      w: 'session.close',
      r: 'session.rename',
      f: 'toggle.sidebar',
      i: 'toggle.context',
      d: 'focus.decisions',
      k: 'palette.open',
      z: 'toggle.zen',
      s: 'terminal.search',
      g: 'diff.uncommitted',
      e: 'panel.expand',
    });
  });

  it('binds the direct extras', () => {
    const keys = defaultKeybindings();
    expect(keys.direct).toEqual({
      'ctrl+tab': ACTION_IDS.mruNext,
      'ctrl+shift+tab': ACTION_IDS.mruPrev,
      'meta+k': ACTION_IDS.paletteOpen,
      'ctrl+t': ACTION_IDS.sessionNew,
      'meta+t': ACTION_IDS.sessionNew,
    });
    expect(chordFor(keys, ACTION_IDS.toggleZen)).toBe('ctrl+space z');
    expect(chordFor(keys, ACTION_IDS.mruNext)).toBe('ctrl+tab');
    // A direct extra never replaces the leader row: the browser can keep `ctrl+t` for itself.
    expect(chordFor(keys, ACTION_IDS.sessionNew)).toBe('ctrl+space t');
  });
});

describe('resolveKeybindings', () => {
  it('moves an action to a new chord and frees the old one', () => {
    const keys = resolveKeybindings({ bindings: { 'toggle.zen': 'y' } });
    expect(keys.bindings['y']).toBe('toggle.zen');
    expect(keys.bindings['z']).toBeUndefined();
  });

  it('routes chords with modifiers to the leader-less table', () => {
    const keys = resolveKeybindings({ bindings: { 'palette.open': 'cmd+p' } });
    expect(keys.direct['meta+p']).toBe('palette.open');
    expect(keys.bindings['k']).toBe('palette.open');
  });

  it('falls back to defaults on an invalid file', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveKeybindings({ bindings: { 'toggle.zen': 42 } })).toEqual(defaultKeybindings());
    expect(resolveKeybindings('nope')).toEqual(defaultKeybindings());
    expect(resolveKeybindings(undefined)).toEqual(defaultKeybindings());
    expect(warn).toHaveBeenCalled();
  });

  it('keeps defaults for chords it cannot parse', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const keys = resolveKeybindings({ bindings: { 'toggle.zen': '+' } });
    expect(keys).toEqual(defaultKeybindings());
    expect(warn).toHaveBeenCalled();
  });
});

describe('action registry', () => {
  it('registers, runs and unregisters without touching the engine', () => {
    const registry = createActionRegistry();
    const run = vi.fn();
    const dispose = registry.register({ id: 'x', title: 'X', run });

    expect(registry.run('x')).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(registry.list().map((a) => a.id)).toEqual(['x']);

    dispose();
    expect(registry.run('x')).toBe(false);
    expect(registry.list()).toEqual([]);
  });

  it('notifies subscribers on change', () => {
    const registry = createActionRegistry();
    const listener = vi.fn();
    registry.subscribe(listener);
    registry.register({ id: 'y', title: 'Y', run: () => {} });
    expect(listener).toHaveBeenCalled();
  });
});
