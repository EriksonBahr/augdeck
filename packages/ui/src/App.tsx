import { useEffect, useLayoutEffect } from 'react';
import { applyChrome } from './shell/chrome';
import { Shell } from './shell/Shell';
import { reloadPage, shouldReload } from './state/reload';
import { startClient, useAugDeckStore } from './state/store';

export function App() {
  const serverVersion = useAugDeckStore((s) => s.serverVersion);
  const keybindings = useAugDeckStore((s) => s.keybindings);

  useLayoutEffect(() => applyChrome(document.documentElement, window.location.search), []);

  useEffect(() => {
    startClient();
  }, []);

  // A daemon that came back on another version serves another bundle than this page.
  useEffect(() => {
    if (shouldReload(serverVersion)) reloadPage();
  }, [serverVersion]);

  return <Shell keybindingsOverrides={keybindings} />;
}
