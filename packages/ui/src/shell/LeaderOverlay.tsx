import type { JSX } from 'react';
import type { LeaderHint } from '../keys/useLeader';

export function LeaderOverlay({
  leader,
  hints,
}: {
  leader: string;
  hints: LeaderHint[];
}): JSX.Element {
  return (
    <div className="leader-overlay" data-testid="leader-overlay" role="status">
      <span className="leader-chord">{leader}</span>
      <ul className="leader-hints">
        {hints.map((hint) => (
          <li key={hint.chord}>
            <kbd>{hint.chord}</kbd>
            <span>{hint.title}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
