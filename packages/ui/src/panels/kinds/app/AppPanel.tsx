import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { parsePanelContent, type AppState } from '@augdeck/shared';
import { InvalidContent } from '../InvalidContent';
import type { PanelKindProps } from '../types';
import { clampHeight, HEIGHT_MIN, initMessage } from '../html/bridge';
import { emitPanelAction } from '../html/transport';
import { appFrameMessage, stateMessage } from './bridge';
import { appSrcdoc } from './runtime';
import './app.css';

/** Same cage as the `html` kind: scripts, and nothing that could reach back out of it. */
export const APP_SANDBOX = 'allow-scripts';

function AppView({
  view,
  state,
  panelId,
  sid,
}: {
  view: string;
  state: AppState;
  panelId: string;
  sid: string;
}): JSX.Element {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(HEIGHT_MIN);
  const [reloads, setReloads] = useState(0);
  const latest = useRef(state);
  latest.current = state;
  const loaded = useRef(false);

  // The view travels once: the document is rebuilt only for a new view or an explicit reload, so
  // a state patch reaches the frame as data and never reloads it.
  const srcDoc = useMemo(() => appSrcdoc(view, latest.current), [view, reloads]);

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const message = appFrameMessage(event, frame.current?.contentWindow ?? null);
      if (message === null) return;
      if (message.type === 'augdeck:resize') {
        setHeight(clampHeight(message.height));
        return;
      }
      if (message.type === 'augdeck:reload') {
        loaded.current = false;
        setReloads((count) => count + 1);
        return;
      }
      // A key pressed in the frame never reaches this document; this one is replayed from the
      // frame element so it bubbles to the window like any other.
      if (message.type === 'augdeck:escape') {
        frame.current?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
        );
        return;
      }
      emitPanelAction({ panelId, sid, action: message.action, payload: message.payload });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [panelId, sid]);

  useEffect(() => {
    if (!loaded.current) return;
    frame.current?.contentWindow?.postMessage(stateMessage(state), '*');
  }, [state]);

  const onLoad = useCallback(() => {
    loaded.current = true;
    const win = frame.current?.contentWindow;
    win?.postMessage(initMessage(panelId, sid), '*');
    win?.postMessage(stateMessage(latest.current), '*');
  }, [panelId, sid]);

  return (
    <iframe
      key={reloads}
      ref={frame}
      className="panel-app"
      data-testid="panel-app"
      title={`app panel ${panelId}`}
      sandbox={APP_SANDBOX}
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      onLoad={onLoad}
    />
  );
}

export function AppPanel({ content, panelId, sid }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('app', content), [content]);
  if (!parsed.success) return <InvalidContent kind="app" error={parsed.error} />;
  return <AppView view={parsed.data.view} state={parsed.data.state} panelId={panelId} sid={sid} />;
}
