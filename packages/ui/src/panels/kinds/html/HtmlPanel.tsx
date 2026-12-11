import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { parsePanelContent } from '@augdeck/shared';
import { InvalidContent } from '../InvalidContent';
import type { PanelKindProps } from '../types';
import { clampHeight, frameMessage, HEIGHT_MIN, initMessage } from './bridge';
import { emitPanelAction } from './transport';
import { srcdocFor } from './wrapper';
import './html.css';

/**
 * `allow-same-origin` next to `allow-scripts` would let the document reach out of the sandbox
 * and rewrite it, which is the same as having no sandbox at all.
 */
export const HTML_SANDBOX = 'allow-scripts';

function HtmlView({
  html,
  panelId,
  sid,
}: {
  html: string;
  panelId: string;
  sid: string;
}): JSX.Element {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(HEIGHT_MIN);
  const srcDoc = useMemo(() => srcdocFor(html), [html]);

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const message = frameMessage(event, frame.current?.contentWindow ?? null);
      if (message === null) return;
      if (message.type === 'augdeck:resize') {
        setHeight(clampHeight(message.height));
        return;
      }
      emitPanelAction({ panelId, sid, action: message.action, payload: message.payload });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [panelId, sid]);

  const onLoad = useCallback(() => {
    frame.current?.contentWindow?.postMessage(initMessage(panelId, sid), '*');
  }, [panelId, sid]);

  return (
    <iframe
      ref={frame}
      className="panel-html"
      data-testid="panel-html"
      title={`html panel ${panelId}`}
      sandbox={HTML_SANDBOX}
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      onLoad={onLoad}
    />
  );
}

export function HtmlPanel({ content, panelId, sid }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('html', content), [content]);
  if (!parsed.success) return <InvalidContent kind="html" error={parsed.error} />;
  return <HtmlView html={parsed.data.html} panelId={panelId} sid={sid} />;
}
