import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type JSX,
} from 'react';
import { chordFromEvent, isEditableTarget } from '../keys/chord';
import { useShellStore } from '../shell/shellStore';
import { actions, useAugDeckStore } from '../state';
import { MirrorChipView, StallChipView } from './Chip';
import { buildChips, chipIntent, wrapIndex, type Chip } from './model';
import './taskbar.css';

const STRIP = '[data-augdeck-taskbar]';

function inStrip(node: EventTarget | null): HTMLElement | null {
  return node instanceof HTMLElement ? node.closest<HTMLElement>(STRIP) : null;
}

/** A stalled tool crosses the threshold with time, not with an event. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Attention strip (F09): a mirror of the sessions blocked in their own TUI, plus the stalled
 * tools. `leader+d` (C6) parks the focus on the strip and the chips take it from there —
 * looking never changes the active tab.
 */
export function TaskbarChips(): JSX.Element | null {
  const sessions = useAugDeckStore((state) => state.sessions);
  const now = useMinuteClock();
  const chips = useMemo(() => buildChips(sessions, now), [sessions, now]);

  const [cursor, setCursor] = useState(0);
  const [engaged, setEngaged] = useState(false);

  const index = chips.length === 0 ? -1 : Math.min(cursor, chips.length - 1);
  const active: Chip | undefined = index < 0 ? undefined : chips[index];

  const elements = useRef(new Map<string, HTMLElement>());
  const returnTo = useRef<HTMLElement | null>(null);
  const latest = useRef({ chips, index });
  latest.current = { chips, index };

  const focusChip = useCallback((next: number): void => {
    const list = latest.current.chips;
    if (next < 0 || next >= list.length) return;
    setCursor(next);
    elements.current.get(list[next].key)?.focus();
  }, []);

  const leave = useCallback((): void => {
    setEngaged(false);
    const target = returnTo.current;
    if (target !== null && target.isConnected) target.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, []);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const strip = inStrip(event.target);
      if (strip === null) {
        if (event.target instanceof HTMLElement) returnTo.current = event.target;
        setEngaged(false);
        return;
      }
      // An empty strip has nothing to steer: it keeps the focus `leader+d` gave it.
      if (latest.current.chips.length === 0) return;
      setEngaged(true);
      // `leader+d` focuses the strip itself; from there the chips own the focus.
      if (event.target === strip) focusChip(latest.current.index);
    };
    document.addEventListener('focusin', onFocusIn, true);
    return () => document.removeEventListener('focusin', onFocusIn, true);
  }, [focusChip]);

  // An answered chip unmounts under the focus; reclaim it for its neighbour, never steal it
  // from a control the user is still using.
  useLayoutEffect(() => {
    if (!engaged) return;
    if (chips.length === 0) {
      leave();
      return;
    }
    if (inStrip(document.activeElement) !== null) return;
    elements.current.get(chips[index].key)?.focus();
  }, [engaged, chips, index, leave]);

  // The strip reads its own emptiness on render (shell/Taskbar) and a chip can arrive without
  // one; left stale, the collapsed strip would hide the chips.
  useLayoutEffect(() => {
    const strip = document.querySelector<HTMLElement>(STRIP);
    if (strip === null) return;
    strip.dataset['empty'] = String(chips.length === 0);
    // A chip landing while `leader+d` holds the empty strip takes the focus over.
    if (chips.length > 0 && document.activeElement === strip) {
      setEngaged(true);
      focusChip(latest.current.index);
    }
  }, [chips.length, focusChip]);

  const goto = useCallback((sid: string): void => {
    useShellStore.getState().activate(sid);
    actions.focusSession(sid);
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (isEditableTarget(event.target)) return;
    const chord = chordFromEvent(event.nativeEvent);
    if (chord.includes('+')) return;
    const intent = chipIntent(active, chord);
    if (intent === null) return;
    event.preventDefault();
    event.stopPropagation();

    switch (intent.type) {
      case 'move':
        focusChip(wrapIndex(index + intent.delta, chips.length));
        return;
      case 'goto':
        goto(intent.sid);
        return;
      case 'exit':
        leave();
        return;
    }
  };

  if (chips.length === 0) return null;

  return (
    <>
      <div className="taskbar-chips" data-testid="taskbar-chips" onKeyDown={onKeyDown}>
        {chips.map((chip, slot) => {
          const frame = {
            active: slot === index,
            bind: (element: HTMLElement | null): void => {
              if (element === null) elements.current.delete(chip.key);
              else elements.current.set(chip.key, element);
            },
            onEnter: () => setCursor(slot),
            onGoto: () => goto(chip.sid),
          };
          return chip.kind === 'stall' ? (
            <StallChipView key={chip.key} chip={chip} {...frame} />
          ) : (
            <MirrorChipView key={chip.key} chip={chip} {...frame} />
          );
        })}
      </div>
      <span className="taskbar-count" data-testid="taskbar-count" title="pending decisions">
        {chips.length}
      </span>
    </>
  );
}
