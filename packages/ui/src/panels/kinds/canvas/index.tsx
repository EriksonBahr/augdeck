import { useMemo, type JSX } from 'react';
import { parsePanelContent } from '@augdeck/shared';
import { InvalidContent } from '../InvalidContent';
import type { PanelKindProps } from '../types';
import { Canvas } from './Canvas';
import './canvas.css';

/** C3 4.3.0 kind `canvas` (F45): the boards of one design file, used as pages. */
export function CanvasPanel({ content, panelId, sid }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('canvas', content), [content]);
  if (!parsed.success) return <InvalidContent kind="canvas" error={parsed.error} />;
  // Another path is another design: its camera and knobs start over.
  return <Canvas key={parsed.data.path} content={parsed.data} panelId={panelId} sid={sid} />;
}
