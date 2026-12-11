import { createContext, useContext } from 'react';
import type { DockviewApi } from 'dockview';

const DockApiContext = createContext<DockviewApi | null>(null);

export const DockApiProvider = DockApiContext.Provider;

/** Seam: feature directories reach Dockview through this, never through `Shell`. */
export function useDockApi(): DockviewApi | null {
  return useContext(DockApiContext);
}
