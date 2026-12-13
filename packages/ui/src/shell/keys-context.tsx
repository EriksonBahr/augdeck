import { createContext, useContext } from 'react';
import type { Keybindings } from '../keys/bindings';

/** The resolved keys and the registry's `run`: a button calls the action its key calls. */
export interface ShellKeys {
  keys: Keybindings;
  run: (actionId: string) => void;
}

const ShellKeysContext = createContext<ShellKeys | null>(null);

export const ShellKeysProvider = ShellKeysContext.Provider;

/** Seam for what Dockview mounts (the empty window), which takes no props from `Shell`. */
export function useShellKeys(): ShellKeys {
  const value = useContext(ShellKeysContext);
  if (value === null) throw new Error('useShellKeys outside <Shell>');
  return value;
}
