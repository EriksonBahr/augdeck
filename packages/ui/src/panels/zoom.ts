import { create } from 'zustand';

/** C6 4.3.0 (F41), in percent. */
export const ZOOM_STEPS = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300] as const;
export const ZOOM_DEFAULT = 100;

/** The next step in `direction`; at an end, the level itself. */
export function stepZoom(level: number, direction: 1 | -1): number {
  const next = direction > 0 ? ZOOM_STEPS.find((step) => step > level) : ZOOM_STEPS.findLast((step) => step < level);
  return next ?? level;
}

/** Viewer state per panel key, never persisted: a panel with no entry is at 100%. */
export interface PanelZoomState {
  levels: ReadonlyMap<string, number>;
  step: (key: string, direction: 1 | -1) => void;
  reset: (key: string) => void;
}

export const usePanelZoom = create<PanelZoomState>((set) => ({
  levels: new Map(),
  step: (key, direction) =>
    set((s) => {
      const level = s.levels.get(key) ?? ZOOM_DEFAULT;
      const next = stepZoom(level, direction);
      return next === level ? {} : { levels: new Map(s.levels).set(key, next) };
    }),
  reset: (key) =>
    set((s) => {
      if (!s.levels.has(key)) return {};
      const levels = new Map(s.levels);
      levels.delete(key);
      return { levels };
    }),
}));
