import { useEffect } from 'react';
import type { ActionRegistry } from '../keys/actions';
import { useShellStore } from '../shell/shellStore';
import { actions, useAugDeckStore } from '../state';
import { createNotifier } from './notifier';
import { toggleSound } from './sound';

/** Palette-only action: F14 asks for no chord, so it stays out of the C6 leader map. */
export const NOTIFY_SOUND_ACTION = 'notify.sound.toggle';

/**
 * Mounts the F14 side effects: OS notifications, favicon/title badge and the sound toggle.
 * Pass the shell's registry to get the palette entry; without it only the badge runs.
 */
export function useNotifications(registry?: ActionRegistry): void {
  useEffect(() => {
    const notifier = createNotifier({
      onActivate: (sid) => {
        useShellStore.getState().activate(sid);
        actions.focusSession(sid);
      },
    });
    notifier.sync(useAugDeckStore.getState());
    const unsubscribe = useAugDeckStore.subscribe((state) => notifier.sync(state));
    return () => {
      unsubscribe();
      notifier.dispose();
    };
  }, []);

  useEffect(() => {
    if (registry === undefined) return undefined;
    return registry.register({
      id: NOTIFY_SOUND_ACTION,
      title: 'Toggle notification sound',
      keywords: ['sound', 'toggle', 'notification', 'mute'],
      section: 'notifications',
      run: () => {
        toggleSound();
      },
    });
  }, [registry]);
}
