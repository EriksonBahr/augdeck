import { useEffect, useMemo, useState, type JSX } from 'react';
import { parsePanelContent } from '@augdeck/shared';
import { InvalidContent } from './InvalidContent';
import { loadMermaid, MERMAID_CONFIG, nextRenderId } from './mermaid-loader';
import type { PanelKindProps } from './types';

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split('\n')[0]?.slice(0, 160) ?? 'unknown error';
}

interface Render {
  svg: string | null;
  error: string | null;
}

const PENDING: Render = { svg: null, error: null };

function MermaidView({ code, panelId }: { code: string; panelId: string }): JSX.Element {
  const [render, setRender] = useState<Render>(PENDING);

  // Keyed on the source: an upsert with the same diagram never re-runs mermaid.
  useEffect(() => {
    let live = true;
    setRender(PENDING);
    void (async () => {
      try {
        const mermaid = await loadMermaid();
        mermaid.initialize(MERMAID_CONFIG);
        await mermaid.parse(code);
        const { svg } = await mermaid.render(nextRenderId(panelId), code);
        if (live) setRender({ svg, error: null });
      } catch (error) {
        if (live) setRender({ svg: null, error: message(error) });
      }
    })();
    return () => {
      live = false;
    };
  }, [code, panelId]);

  if (render.error !== null) {
    return (
      <div className="panel-mermaid-fallback" data-testid="mermaid-fallback">
        <p className="panel-note" role="status">{`diagram failed: ${render.error}`}</p>
        <pre className="panel-code">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  if (render.svg === null) return <p className="panel-note">rendering diagram…</p>;

  return (
    <div
      className="panel-mermaid"
      data-testid="mermaid-svg"
      dangerouslySetInnerHTML={{ __html: render.svg }}
    />
  );
}

export function MermaidPanel({ content, panelId }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('mermaid', content), [content]);
  if (!parsed.success) return <InvalidContent kind="mermaid" error={parsed.error} />;
  return <MermaidView code={parsed.data} panelId={panelId} />;
}
