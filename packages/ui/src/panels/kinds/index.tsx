import type { JSX } from 'react';
import { parsePanelContent, type Panel, type PanelKind } from '@augdeck/shared';
import { AppPanel } from './app';
import { CanvasPanel } from './canvas';
import { DiffPanel } from './diff';
import { HtmlPanel } from './html';
import { MarkdownPanel } from './MarkdownPanel';
import { MermaidPanel } from './MermaidPanel';
import { OtherPanel } from './OtherPanel';
import { ProgressPanel } from './ProgressPanel';
import { StackPanel } from './stack';
import { doneCount, TasklistPanel } from './TasklistPanel';
import { TablePanel } from './TablePanel';
import type { PanelKindProps } from './types';

const RENDERERS: Record<PanelKind, (props: PanelKindProps) => JSX.Element> = {
  markdown: MarkdownPanel,
  mermaid: MermaidPanel,
  diff: DiffPanel,
  table: TablePanel,
  tasklist: TasklistPanel,
  progress: ProgressPanel,
  stack: StackPanel,
  other: OtherPanel,
  html: HtmlPanel,
  app: AppPanel,
  canvas: CanvasPanel,
};

export function PanelBody({ panel, expanded = false }: { panel: Panel; expanded?: boolean }): JSX.Element {
  const Renderer = RENDERERS[panel.kind];
  return (
    <Renderer
      content={panel.content}
      panelId={panel.panelId}
      sid={panel.sid}
      expanded={expanded}
      updatedAt={panel.updatedAt}
    />
  );
}

/** Tasklists carry their progress in the tab; other kinds have nothing worth counting. */
export function titleBadge(panel: Panel): string | null {
  if (panel.kind !== 'tasklist') return null;
  const parsed = parsePanelContent('tasklist', panel.content);
  if (!parsed.success) return null;
  return `${doneCount(parsed.data.tasks)}/${parsed.data.tasks.length}`;
}

export {
  AppPanel,
  DiffPanel,
  HtmlPanel,
  MarkdownPanel,
  MermaidPanel,
  OtherPanel,
  ProgressPanel,
  StackPanel,
  TablePanel,
  TasklistPanel,
};
export type { PanelKindProps };
