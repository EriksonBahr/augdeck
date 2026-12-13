import type { JSX } from 'react';
import { FeedbackCount } from './FeedbackDialog';
import { useShellKeys } from './keys-context';
import { useShellServices } from './services';

const LABEL: Record<string, string> = {
  connecting: 'connecting…',
  open: 'connected',
  closed: 'disconnected',
};

/** C6 5.1.0: a row of the shell's own, under the workspace; it covers nothing. Hidden in zen. */
export function StatusBar(): JSX.Element {
  const services = useShellServices();
  const connection = services.useConnection();
  const count = services.useSessions().length;
  const version = services.useServerVersion();
  const lastError = services.useLastError();
  const { leader } = useShellKeys().keys;

  return (
    <footer className="statusbar" data-testid="statusbar">
      <p className={`status status-${connection}`} data-testid="status">
        {LABEL[connection] ?? connection} · {count} {count === 1 ? 'session' : 'sessions'}
        {version === null ? null : ` · augdeckd ${version}`}
        {lastError === null ? null : (
          <>
            {' · '}
            <span className="status-error" title={lastError.msg}>{`error: ${lastError.msg}`}</span>
          </>
        )}
        <FeedbackCount />
      </p>
      <span className="statusbar-hint">
        <kbd>{leader}</kbd> leader
      </span>
    </footer>
  );
}
