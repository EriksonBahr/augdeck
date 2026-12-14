import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { CANVAS_COMMENTS_MAX, type PanelContent } from '@augdeck/shared';
import { Icon } from '../../../shell/icons';
import { nextStop, percent } from './camera';
import { Designs } from './Designs';
import { KnobControl } from './KnobControl';
import type { Knob } from './parse';
import { Save, SaveRefusal } from './Save';

/** From this toolbar width the labels are the long ones. */
export const WIDE_PX = 640;
/** Under this width Fit shows its icon alone; its name stays. */
export const COMPACT_PX = 340;

const HINT = 'Click an element or a board title to comment · ';

const px = (value: string): number => Number.parseFloat(value) || 0;

/** What a zone's children take side by side, whatever room its row gives it. */
function natural(zone: HTMLElement | null): number {
  if (zone === null) return 0;
  const children = [...zone.children] as HTMLElement[];
  const gap = px(getComputedStyle(zone).columnGap);
  return children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0) + gap * Math.max(0, children.length - 1);
}

/**
 * F46 toolbar. view (left) and act (right) share the first row, which never wraps; vary takes a
 * row of its own under it unless all three fit in one.
 */
export function Toolbar({
  zoom,
  onStep,
  onFit,
  onActual,
  knobs,
  values,
  onKnob,
  working,
  commenting,
  canComment,
  onComment,
  sid,
  panelId,
  content,
}: {
  zoom: number;
  /** To the next stop, about the centre of the view. */
  onStep: (direction: 1 | -1) => void;
  onFit: () => void;
  onActual: () => void;
  /** The file's knobs; a board's own sit beside its title. */
  knobs: Knob[];
  values: Record<string, string>;
  onKnob: (name: string, value: string) => void;
  /** C4 `working`. */
  working: boolean;
  /** Picking, or the box of a pick open. */
  commenting: boolean;
  /** False once the viewer holds as many comments as one send takes. */
  canComment: boolean;
  onComment: () => void;
  sid: string;
  panelId: string;
  content: PanelContent['canvas'];
}): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const vary = useRef<HTMLDivElement>(null);
  const act = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [inline, setInline] = useState(false);
  const wide = width >= WIDE_PX;
  const size = wide ? 'wide' : width > 0 && width < COMPACT_PX ? 'compact' : 'dock';
  const hasVary = knobs.length > 0 || working;

  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return undefined;
    const read = (): void => setWidth(element.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A zone's children measure the same in either row and the labels follow the width alone, so
  // this settles in one pass instead of flipping at the edge.
  useLayoutEffect(() => {
    const first = row.current;
    if (first === null) return;
    const style = getComputedStyle(first);
    const room = width - px(style.paddingLeft) - px(style.paddingRight);
    const need = natural(view.current) + natural(vary.current) + natural(act.current) + 2 * px(style.columnGap);
    const next = hasVary && width > 0 && room >= need;
    if (next !== inline) setInline(next);
  });

  const level = percent(zoom);
  const variations = hasVary ? (
    <div
      ref={vary}
      className="canvas-zone canvas-vary"
      data-zone="vary"
      role="group"
      aria-label="Variations"
      data-inline={inline}
    >
      {knobs.length > 0 ? <span className="canvas-zone-name">Variations</span> : null}
      {knobs.map((knob) => (
        <KnobControl
          key={knob.name}
          knob={knob}
          value={values[knob.name] ?? knob.options[0] ?? ''}
          onChange={(value) => onKnob(knob.name, value)}
        />
      ))}
      {working ? (
        <span className="canvas-presence" data-testid="canvas-presence" role="status">
          Claude is working
        </span>
      ) : null}
    </div>
  ) : null;

  return (
    <div ref={root} className="canvas-toolbar" role="toolbar" aria-label="Canvas" data-size={size}>
      <div ref={row} className="canvas-toolbar-row" data-testid="canvas-toolbar-row">
        <div ref={view} className="canvas-zone" data-zone="view">
          <Designs sid={sid} panelId={panelId} content={content} />
          <span className="panel-zoom" role="group" aria-label="Canvas zoom">
            <button type="button" aria-label="Zoom out" disabled={nextStop(zoom, -1) === zoom} onClick={() => onStep(-1)}>
              −
            </button>
            <button
              type="button"
              className="panel-zoom-level"
              data-testid="canvas-zoom"
              aria-label={`Reset zoom (${level}%)`}
              title="Back to 100%"
              onClick={onActual}
            >
              {level}%
            </button>
            <button type="button" aria-label="Zoom in" disabled={nextStop(zoom, 1) === zoom} onClick={() => onStep(1)}>
              +
            </button>
          </span>
          <button type="button" className="canvas-tool" data-testid="canvas-fit" title="Fit every board in view" onClick={onFit}>
            <Icon name="fit" />
            <span className="canvas-label">Fit</span>
          </button>
        </div>
        {inline ? variations : null}
        <div ref={act} className="canvas-zone canvas-act" data-zone="act">
          <button
            type="button"
            className="canvas-tool"
            data-testid="canvas-comment"
            aria-pressed={commenting}
            disabled={!commenting && !canComment}
            title={canComment ? 'Comment on an element or a whole board' : `${CANVAS_COMMENTS_MAX} comments: send them first`}
            onClick={onComment}
          >
            <Icon name="comment" />
            {commenting ? 'Commenting' : 'Comment'}
          </button>
          <Save sid={sid} panelId={panelId} content={content} wide={wide} />
        </div>
      </div>
      <div className="canvas-strip" data-testid="canvas-strip" role="status" aria-live="polite">
        {commenting ? (
          <>
            {HINT}
            <kbd>Esc</kbd> cancels
          </>
        ) : null}
      </div>
      <SaveRefusal sid={sid} panelId={panelId} content={content} />
      {inline ? null : variations}
    </div>
  );
}
