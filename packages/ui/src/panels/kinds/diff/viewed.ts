import { create } from 'zustand';

/**
 * C6 4.1.0: viewed marks are viewer memory, never persisted. A mark names a file's fingerprint,
 * not just its path, so a file whose diff changed reads as not viewed without anyone clearing it.
 */
interface ViewedState {
  /** `sid/panelId` -> marks. */
  marks: Map<string, ReadonlySet<string>>;
  toggle: (panel: string, mark: string) => void;
}

export const useViewed = create<ViewedState>((set) => ({
  marks: new Map(),
  toggle: (panel, mark) =>
    set((s) => {
      const next = new Set(s.marks.get(panel));
      if (next.has(mark)) next.delete(mark);
      else next.add(mark);
      return { marks: new Map(s.marks).set(panel, next) };
    }),
}));

export function viewedMark(path: string, fingerprint: string): string {
  return `${path}\0${fingerprint}`;
}
