import { useState } from 'react';
import type { CSSProperties, JSX } from 'react';
import { ACTION_IDS } from '../keys/actions';
import { chordFor } from '../keys/bindings';
import { AppMark } from './icons';
import { ImportSessions, useLiveSessions } from './ImportSessions';
import { useShellKeys } from './keys-context';
import { Sash, SASH_CENTRE } from './Sash';

/** C6 5.5.0: with no session, what is open elsewhere beside how to open one here. */
export function EmptyWindow(): JSX.Element {
  const live = useLiveSessions();
  const [ratio, setRatio] = useState(SASH_CENTRE);
  const split = live !== null && live.length > 0;

  return (
    <div className="empty-window" data-testid="empty-window" data-pending={live === null ? '' : undefined}>
      <div
        className="empty-window-halves"
        data-split={split ? '' : undefined}
        style={{ '--split': `${ratio * 100}%` } as CSSProperties}
      >
        {split ? (
          <>
            <ImportSessions live={live} />
            <Sash label="resize the import list" ratio={ratio} onChange={setRatio} />
          </>
        ) : null}
        <NewSession />
      </div>
    </div>
  );
}

function NewSession(): JSX.Element {
  const { keys, run } = useShellKeys();
  const newSession = chordFor(keys, ACTION_IDS.sessionNew);
  const hints: Array<[string | undefined, string]> = [
    [keys.leader, 'then a key: the leader for every shortcut'],
    [chordFor(keys, ACTION_IDS.paletteOpen), 'command palette'],
    [chordFor(keys, ACTION_IDS.toggleSidebar), 'show or hide the fleet'],
  ];

  return (
    <section className="empty-window-half" aria-label="open a session">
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
    </section>
  );
}
