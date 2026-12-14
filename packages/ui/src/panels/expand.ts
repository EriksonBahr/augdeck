import { useEffect, type RefObject } from 'react';
import { create } from 'zustand';
import { useShellStore } from '../shell/shellStore';

/** A panel of the context dock, and the session that was visible when it was shown. */
export interface PanelRef {
  key: string;
  sid: string;
}

/** F38, C6 4.1.0: viewer state only, never persisted, one panel at a time. */
export interface PanelExpandState {
  /** What the context dock shows now; the host keeps it current. */
  active: PanelRef | null;
  expanded: PanelRef | null;
  setActive: (active: PanelRef | null) => void;
  open: () => void;
  close: () => void;
  toggle: () => void;
}

export const usePanelExpand = create<PanelExpandState>((set, get) => ({
  active: null,
  expanded: null,
  setActive: (active) =>
    set((s) => (s.active?.key === active?.key && s.active?.sid === active?.sid ? {} : { active })),
  open: () => {
    const { active } = get();
    if (active === null) return;
    // A collapsed dock is not displayed, and neither would its panel be over the window.
    useShellStore.getState().revealContext();
    set({ expanded: active });
  },
  close: () => set((s) => (s.expanded === null ? {} : { expanded: null })),
  toggle: () => (get().expanded === null ? get().open() : get().close()),
}));

/**
 * `esc` closes the expanded panel when it comes from inside it or from nowhere in particular. It
 * listens on the window, after everything else: an open leader consumes its own `esc` first, and
 * a dialog over the panel keeps its own.
 *
 * An ancestor of the host is nowhere in particular: the host covers the window, so a focused
 * ancestor (the body, or dockview's focusable content container) was a press on the panel where
 * nothing could take the focus.
 */
export function useEscapeCloses(host: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      const element = host.current;
      const inside =
        target === window ||
        (target instanceof Node && element !== null && (element.contains(target) || target.contains(element)));
      if (!inside) return;
      event.preventDefault();
      usePanelExpand.getState().close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [host, on]);
}
