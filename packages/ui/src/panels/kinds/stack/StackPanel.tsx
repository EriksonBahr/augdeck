import { useMemo, type JSX } from 'react';
import { parsePanelContent, type Component } from '@augdeck/shared';
import { InvalidContent } from '../InvalidContent';
import { MarkdownPanel } from '../MarkdownPanel';
import { MermaidPanel } from '../MermaidPanel';
import { ProgressPanel } from '../ProgressPanel';
import { TablePanel } from '../TablePanel';
import { TasklistPanel } from '../TasklistPanel';
import type { PanelKindProps } from '../types';
import './stack.css';

/**
 * Ladder of freedom, step 2 (C3 1.3.0): an embedded block is rendered by the F10 renderer of its
 * own kind, never redrawn here. That is what keeps the rail badge, the progress animation and
 * the table virtualisation working inside a stack.
 */
function StackItem({ item, panelId, sid }: { item: Component; panelId: string; sid: string }): JSX.Element {
  switch (item.type) {
    case 'text':
      return <MarkdownPanel content={item.md} panelId={panelId} sid={sid} />;
    case 'hint':
      return (
        <p className="stack-hint" data-testid="stack-hint">
          {item.text}
        </p>
      );
    case 'divider':
      return <hr className="stack-divider" data-testid="stack-divider" />;
    case 'progress': {
      const { type, ...content } = item;
      return <ProgressPanel content={content} panelId={panelId} sid={sid} />;
    }
    case 'table': {
      const { type, ...content } = item;
      return <TablePanel content={content} panelId={panelId} sid={sid} />;
    }
    case 'tasklist': {
      const { type, ...content } = item;
      return <TasklistPanel content={content} panelId={panelId} sid={sid} />;
    }
    case 'mermaid':
      return <MermaidPanel content={item.src} panelId={panelId} sid={sid} />;
  }
}

export function StackPanel({ content, panelId, sid }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('stack', content), [content]);
  if (!parsed.success) return <InvalidContent kind="stack" error={parsed.error} />;

  return (
    <div className="panel-stack" data-testid="panel-stack">
      {parsed.data.items.map((item, index) => (
        <div className="stack-block" key={index} data-type={item.type}>
          <StackItem item={item} panelId={`${panelId}#${index}`} sid={sid} />
        </div>
      ))}
    </div>
  );
}
