import { useEffect } from 'react';
import { FeedbackCount } from './shell/FeedbackDialog';
import { Shell } from './shell/Shell';
import { reloadPage, shouldReload } from './state/reload';
import { startClient, useAugDeckStore } from './state/store';

const LABEL: Record<string, string> = {
  connecting: 'connecting…',
  open: 'connected',
  closed: 'disconnected',
};

export function App() {
  const connection = useAugDeckStore((s) => s.connection);
  const sessionCount = useAugDeckStore((s) => s.sessions.size);
  const serverVersion = useAugDeckStore((s) => s.serverVersion);
  const keybindings = useAugDeckStore((s) => s.keybindings);
  const lastError = useAugDeckStore((s) => s.lastError);

  useEffect(() => {
    startClient();
  }, []);

  // A daemon that came back on another version serves another bundle than this page.
  useEffect(() => {
    if (shouldReload(serverVersion)) reloadPage();
  }, [serverVersion]);

  return (
    <>
      <Shell keybindingsOverrides={keybindings} />
      <p className={`status status-pill status-${connection}`} data-testid="status">
        {LABEL[connection] ?? connection} · {sessionCount} {sessionCount === 1 ? 'session' : 'sessions'}
        {serverVersion === null ? null : ` · augdeckd ${serverVersion}`}
        {lastError === null ? null : ` · error: ${lastError.msg}`}
        <FeedbackCount />
      </p>
    </>
  );
}
