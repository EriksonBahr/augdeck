import type { JSX } from 'react';
import { ACTION_IDS } from '../keys/actions';
import { chordFor } from '../keys/bindings';
import { AppMark } from './icons';
import { useShellKeys } from './keys-context';

/** C6 5.1.0: with no session the terminal's place says how to open one. */
export function EmptyWindow(): JSX.Element {
  const { keys, run } = useShellKeys();
  const newSession = chordFor(keys, ACTION_IDS.sessionNew);
  const hints: Array<[string | undefined, string]> = [
    [keys.leader, 'then a key: the leader for every shortcut'],
    [chordFor(keys, ACTION_IDS.paletteOpen), 'command palette'],
    [chordFor(keys, ACTION_IDS.toggleSidebar), 'show or hide the fleet'],
  ];

  return (
    <div className="empty-window" data-testid="empty-window">
      <AppMark size={64} />
      <h1 className="empty-window-title">No sessions yet</h1>
      <p className="empty-window-lede">
        Each session is a real Claude Code terminal in one folder. Open the first one.
      </p>
      <button type="button" className="empty-window-new" onClick={() => run(ACTION_IDS.sessionNew)}>
        New session
        {newSession === undefined ? null : <kbd>{newSession}</kbd>}
      </button>
      <dl className="empty-window-hints">
        {hints.flatMap(([chord, what]) =>
          chord === undefined
            ? []
            : [
                <div key={what}>
                  <dt>
                    <kbd>{chord}</kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>,
              ],
        )}
      </dl>
    </div>
  );
}
