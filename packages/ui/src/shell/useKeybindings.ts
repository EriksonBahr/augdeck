import { useMemo } from 'react';
import { resolveKeybindings, type Keybindings } from '../keys/bindings';

export function useKeybindings(overrides?: unknown): Keybindings {
  return useMemo(() => resolveKeybindings(overrides), [overrides]);
}
