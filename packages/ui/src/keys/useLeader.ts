import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ActionRegistry, AugDeckAction } from './actions';
import type { Keybindings } from './bindings';
import { createLeaderEngine } from './leader';

export interface LeaderHint {
  chord: string;
  title: string;
}

/** Only registered actions are advertised; unimplemented C6 rows stay hidden. */
export function leaderHints(keys: Keybindings, actions: readonly AugDeckAction[]): LeaderHint[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  return Object.entries(keys.bindings)
    .flatMap(([chord, id]) => {
      const action = byId.get(id);
      return action === undefined ? [] : [{ chord, title: action.title }];
    })
    .sort((a, b) => a.chord.localeCompare(b.chord));
}

export function useActions(registry: ActionRegistry): readonly AugDeckAction[] {
  return useSyncExternalStore(registry.subscribe, registry.list, registry.list);
}

export interface UseLeaderOptions {
  registry: ActionRegistry;
  keys: Keybindings;
  target?: EventTarget;
}

export function useLeader({ registry, keys, target }: UseLeaderOptions): {
  open: boolean;
  cancel: () => void;
} {
  const [open, setOpen] = useState(false);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const cancelRef = useRef<() => void>(() => {});

  useEffect(() => {
    const engine = createLeaderEngine({
      target: target ?? document,
      keys: () => keysRef.current,
      run: (id) => registry.run(id),
      onOpenChange: setOpen,
    });
    cancelRef.current = engine.cancel;
    return () => {
      cancelRef.current = () => {};
      engine.dispose();
    };
  }, [registry, target]);

  return { open, cancel: () => cancelRef.current() };
}
