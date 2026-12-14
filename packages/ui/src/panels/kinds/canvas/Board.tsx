import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react';
import { HTML_SANDBOX } from '../html';
import { boardSrcdoc } from './frame/document';
import {
  frameMessage,
  knobMessage,
  patchMessage,
  pickMessage,
  send,
  stylesMessage,
  type FrameMessage,
} from './frame/messages';
import { KnobControl } from './KnobControl';
import type { Placed, Rect } from './layout';
import type { Board as BoardDesign } from './parse';
import { patchBoard } from './patch';

/** How long a changed element keeps its outline and tag. */
export const MARK_MS = 1000;

/** What a board tells the canvas: a frame's report, a restart, or its title picked. */
export type BoardReport =
  | Extract<FrameMessage, { type: 'canvas:link' | 'canvas:wheel' | 'canvas:picked' | 'canvas:click' }>
  | { type: 'restarted' }
  | { type: 'title' };

/** A pending comment's number where it was made; no rect = the whole board. */
export interface Pin {
  n: number;
  rect: Rect | null;
}

interface Page {
  source: string;
  styles: string;
  sheets: Record<string, string>;
  knobs: Record<string, string>;
}

const sameRecord = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => a[key] === b[key]);

interface BoardProps {
  board: BoardDesign;
  place: Placed;
  styles: string;
  /** Every knob this board sees, file and its own, resolved. */
  knobs: Record<string, string>;
  onKnob: (scope: string, name: string, value: string) => void;
  onReport: (board: string, report: BoardReport) => void;
  /** Comment mode: a click picks instead of using; the title picks the board. */
  picking: boolean;
  pins: readonly Pin[];
}

/**
 * One board: a caged frame that is built once per start and then kept in step by data. `live` is
 * what the page reflects; a change is the difference from it, so whatever the page's own script
 * did since stays unless the new source rewrites that very node.
 */
function BoardView({ board, place, styles, knobs, onKnob, onReport, picking, pins }: BoardProps): JSX.Element {
  const frame = useRef<HTMLIFrameElement>(null);
  const [start, setStart] = useState(0);
  const [marks, setMarks] = useState<Rect[]>([]);
  const [hover, setHover] = useState<Rect | null>(null);
  const wanted = useRef<Page>({ source: board.source, styles, sheets: board.sheets, knobs });
  wanted.current = { source: board.source, styles, sheets: board.sheets, knobs };
  const live = useRef<Page | null>(null);

  // A start reads what is wanted at that moment; later changes reach it as data.
  const baked = useMemo<Page>(() => wanted.current, [start]);
  const srcDoc = useMemo(() => boardSrcdoc(baked.source, baked.styles, { knobs: baked.knobs }, baked.sheets), [baked]);

  const restart = useCallback((): void => {
    live.current = null;
    setStart((n) => n + 1);
    onReport(board.id, { type: 'restarted' });
  }, [board.id, onReport]);

  const sync = useCallback((): void => {
    const current = live.current;
    if (current === null) return;
    const next = wanted.current;
    const patched = next.source !== current.source;
    if (patched) {
      const ops = patchBoard(current.source, next.source);
      if (ops === 'reload') {
        restart();
        return;
      }
      send(frame.current, patchMessage(ops));
    }
    // A patch may have put back a placeholder empty: the stylesheets follow every patch.
    const sheets = Object.keys(next.sheets).length > 0;
    if (next.styles !== current.styles || !sameRecord(next.sheets, current.sheets) || (patched && sheets)) {
      send(frame.current, stylesMessage(next.styles, next.sheets));
    }
    for (const name of new Set([...Object.keys(current.knobs), ...Object.keys(next.knobs)])) {
      const value = next.knobs[name] ?? null;
      if ((current.knobs[name] ?? null) !== value) send(frame.current, knobMessage(name, value));
    }
    live.current = next;
  }, [restart]);

  const knobsKey = JSON.stringify(knobs);
  useEffect(sync, [board.source, board.sheets, styles, knobsKey, sync]);

  useEffect(() => {
    if (live.current !== null) send(frame.current, pickMessage(picking));
    if (!picking) setHover(null);
  }, [picking]);

  useEffect(() => {
    if (marks.length === 0) return undefined;
    const timer = setTimeout(() => setMarks([]), MARK_MS);
    return () => clearTimeout(timer);
  }, [marks]);

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const message = frameMessage(event, frame.current?.contentWindow ?? null);
      if (message === null) return;
      switch (message.type) {
        case 'canvas:changed':
          setMarks(message.rects);
          return;
        case 'canvas:restart':
          restart();
          return;
        case 'canvas:hover':
          if (picking) setHover(message.rect);
          return;
        case 'canvas:escape':
          // A key pressed in the frame never reaches this document: replayed so it bubbles here.
          frame.current?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
          );
          return;
        default:
          onReport(board.id, message);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [board.id, onReport, restart, picking]);

  const onLoad = (): void => {
    live.current = baked;
    if (picking) send(frame.current, pickMessage(true));
    sync();
  };

  const style = {
    left: place.x,
    top: place.y,
    width: place.w,
    height: place.h,
    '--board-w': place.w,
  } as CSSProperties;

  return (
    <div className="canvas-board" data-testid="canvas-board" data-board={board.id} style={style}>
      <div className="canvas-board-head">
        {place.heading === undefined ? null : (
          <span className="canvas-section" data-testid="canvas-section" title={place.heading}>
            {place.heading}
          </span>
        )}
        {picking ? (
          <button
            type="button"
            className="canvas-board-title"
            title={`Comment on the whole board ${board.title}`}
            onClick={() => onReport(board.id, { type: 'title' })}
          >
            {board.title}
          </button>
        ) : (
          <span className="canvas-board-title" title={board.title}>
            {board.title}
          </span>
        )}
        {board.knobs.map((knob) => (
          <KnobControl
            key={knob.name}
            knob={knob}
            value={knobs[knob.name] ?? knob.options[0] ?? ''}
            onChange={(value) => onKnob(board.id, knob.name, value)}
          />
        ))}
      </div>
      <iframe
        key={start}
        ref={frame}
        className="canvas-frame"
        data-testid="canvas-frame"
        title={`board ${board.title}`}
        sandbox={HTML_SANDBOX}
        srcDoc={srcDoc}
        onLoad={onLoad}
      />
      {marks.map((rect, index) => (
        <div
          key={`${start}-${index}-${rect.x}-${rect.y}`}
          className="canvas-mark"
          data-testid="canvas-mark"
          style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
        >
          <span className="canvas-mark-tag">Claude</span>
        </div>
      ))}
      {hover === null ? null : (
        <div
          className="canvas-hover"
          data-testid="canvas-hover"
          style={{ left: hover.x, top: hover.y, width: hover.w, height: hover.h }}
        />
      )}
      {pins.map((pin) => (
        <span
          key={pin.n}
          className="canvas-pin"
          data-testid="canvas-pin"
          style={{ left: pin.rect?.x ?? 0, top: pin.rect?.y ?? 0 }}
        >
          {pin.n}
        </span>
      ))}
    </div>
  );
}

/** A page whose text did not change keeps its props by value: it neither renders nor hears anything. */
export const Board = memo(
  BoardView,
  (a, b) =>
    a.board === b.board &&
    a.styles === b.styles &&
    a.onKnob === b.onKnob &&
    a.onReport === b.onReport &&
    a.picking === b.picking &&
    a.pins === b.pins &&
    a.place.x === b.place.x &&
    a.place.y === b.place.y &&
    a.place.w === b.place.w &&
    a.place.h === b.place.h &&
    a.place.heading === b.place.heading &&
    sameRecord(a.knobs, b.knobs),
);
