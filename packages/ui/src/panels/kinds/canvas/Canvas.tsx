import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent,
} from 'react';
import type { PanelContent } from '@augdeck/shared';
import { panelKey, useAugDeckStore } from '../../../state/store';
import { Board, type BoardReport } from './Board';
import { fit, pan, wheelPixels, wheelZoom, zoomAt, type Camera, type Size } from './camera';
import { bounds, placeBoards, type Placed } from './layout';
import { knobValues, parseDesign, type Design } from './parse';
import { Toolbar } from './Toolbar';

type CanvasContent = PanelContent['canvas'];

/** Knob values by scope: `''` for the file's, a board id for that board's. */
type Chosen = Record<string, Record<string, string>>;

/** The viewer's own state per panel, kept while the panel lives; a new path starts over. */
interface Memory {
  path: string;
  camera: Camera | null;
  chosen: Chosen;
}

const memory = new Map<string, Memory>();

const HOME: Camera = { x: 0, y: 0, zoom: 1 };

const PROBLEM: Record<NonNullable<CanvasContent['problem']>, string> = {
  missing: 'The file is gone: showing the last render. Writing it again brings it back.',
  too_large: 'The file is over 512 KB: showing the last render.',
  no_boards: 'The file has no board (<template data-board="id">): showing the last render.',
};

/** Under CSS `zoom` (the panel's own), client px and layout px differ by this factor. */
function cssScale(element: HTMLElement): number {
  const width = element.offsetWidth;
  return width > 0 ? element.getBoundingClientRect().width / width || 1 : 1;
}

export function Canvas({ content, panelId, sid }: { content: CanvasContent; panelId: string; sid: string }): JSX.Element {
  const key = panelKey(sid, panelId);
  const [remembered] = useState(() => {
    const kept = memory.get(key);
    return kept?.path === content.path ? kept : null;
  });
  const [camera, setCamera] = useState<Camera | null>(remembered?.camera ?? null);
  const [chosen, setChosen] = useState<Chosen>(remembered?.chosen ?? {});
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);
  const working = useAugDeckStore((s) => s.sessions.get(sid)?.state === 'working');
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    memory.set(key, { path: content.path, camera, chosen });
  }, [key, content.path, camera, chosen]);
  useEffect(
    () => () => {
      if (!useAugDeckStore.getState().panels.has(key)) memory.delete(key);
    },
    [key],
  );

  const design = useMemo(() => parseDesign(content.html), [content.html]);
  const lastGood = useRef<Design | null>(null);
  if (design.boards.length > 0) lastGood.current = design;
  const shown = design.boards.length > 0 ? design : (lastGood.current ?? design);

  const placed = useMemo(() => placeBoards(shown.boards), [shown]);
  const places = useMemo(() => new Map<string, Placed>(placed.map((p) => [p.id, p])), [placed]);
  const fileValues = useMemo(() => knobValues(shown.knobs, chosen['']), [shown, chosen]);
  const boardValues = useMemo(
    () => new Map(shown.boards.map((b) => [b.id, { ...fileValues, ...knobValues(b.knobs, chosen[b.id]) }])),
    [shown, chosen, fileValues],
  );

  const view = camera ?? HOME;
  const latest = useRef({ view, size, places });
  latest.current = { view, size, places };

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const read = (): void => setSize({ w: element.clientWidth, h: element.clientHeight });
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fitAll = useCallback((): void => {
    const all = bounds([...latest.current.places.values()]);
    const { size: current } = latest.current;
    if (all !== null && current.w > 0 && current.h > 0) setCamera(fit(all, current));
  }, []);

  // The first show fits every board; a file change never moves the camera.
  useEffect(() => {
    if (camera === null && size.w > 0 && size.h > 0 && placed.length > 0) fitAll();
  }, [camera, size, placed, fitAll]);

  /** (px, py): the pointer in viewport layout px. */
  const wheel = useCallback((dx: number, dy: number, mode: number, zoom: boolean, px: number, py: number): void => {
    const { w, h } = latest.current.size;
    setCamera((current) => {
      const from = current ?? HOME;
      if (zoom) return wheelZoom(from, wheelPixels(dy, mode, h), px, py);
      return pan(from, -wheelPixels(dx, mode, w), -wheelPixels(dy, mode, h));
    });
  }, []);

  const onReport = useCallback(
    (id: string, report: BoardReport): void => {
      const { view: at, size: room, places: all } = latest.current;
      if (report.type === 'canvas:link') {
        const target = all.get(report.board);
        if (target !== undefined && room.w > 0 && room.h > 0) setCamera(fit(target, room));
        return;
      }
      const place = all.get(id);
      if (place === undefined) return;
      wheel(report.dx, report.dy, report.mode, report.zoom, at.x + (place.x + report.x) * at.zoom, at.y + (place.y + report.y) * at.zoom);
    },
    [wheel],
  );

  // React's wheel listener is passive: only a native one may keep the panel from scrolling.
  useEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const scale = cssScale(element);
      const rect = element.getBoundingClientRect();
      wheel(
        event.deltaX,
        event.deltaY,
        event.deltaMode,
        event.ctrlKey || event.metaKey,
        (event.clientX - rect.left) / scale,
        (event.clientY - rect.top) / scale,
      );
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [wheel]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const spread = useRef<number | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest('.canvas-board-head, .canvas-notice') !== null) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    spread.current = null;
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const last = pointers.current.get(event.pointerId);
    if (last === undefined) return;
    const scale = cssScale(event.currentTarget);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const [a, b] = [...pointers.current.values()];
    if (a !== undefined && b !== undefined) {
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const before = spread.current;
      spread.current = distance;
      if (before === null || before <= 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const px = ((a.x + b.x) / 2 - rect.left) / scale;
      const py = ((a.y + b.y) / 2 - rect.top) / scale;
      setCamera((current) => zoomAt(current ?? HOME, (current ?? HOME).zoom * (distance / before), px, py));
      return;
    }
    const dx = (event.clientX - last.x) / scale;
    const dy = (event.clientY - last.y) / scale;
    setCamera((current) => pan(current ?? HOME, dx, dy));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>): void => {
    pointers.current.delete(event.pointerId);
    spread.current = null;
    if (pointers.current.size === 0) setDragging(false);
  };

  const choose = useCallback((scope: string, name: string, value: string): void => {
    setChosen((current) => ({ ...current, [scope]: { ...current[scope], [name]: value } }));
  }, []);
  const chooseFile = useCallback((name: string, value: string): void => choose('', name, value), [choose]);

  const problems =
    content.problem === undefined
      ? design.problems
      : [PROBLEM[content.problem], ...(design.boards.length > 0 ? design.problems : [])];

  const layer = {
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
    '--canvas-zoom': view.zoom,
  } as CSSProperties;

  return (
    <div className="canvas" data-testid="panel-canvas">
      <Toolbar
        zoom={view.zoom}
        onFit={fitAll}
        onActual={() => setCamera((current) => zoomAt(current ?? HOME, 1, size.w / 2, size.h / 2))}
        knobs={shown.knobs}
        values={fileValues}
        onKnob={chooseFile}
        working={working}
      />
      <div
        ref={viewport}
        className="canvas-viewport"
        data-testid="canvas-viewport"
        data-dragging={dragging}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div className="canvas-layer" data-testid="canvas-layer" style={layer}>
          {shown.boards.map((board) => {
            const place = places.get(board.id);
            if (place === undefined) return null;
            return (
              <Board
                key={board.id}
                board={board}
                place={place}
                styles={shown.styles}
                knobs={boardValues.get(board.id) ?? fileValues}
                onKnob={choose}
                onReport={onReport}
              />
            );
          })}
        </div>
        {problems.length > 0 ? (
          <div className="canvas-notice" data-testid="canvas-notice" role="status">
            <p>{problems[0]}</p>
            {problems.length > 1 ? (
              <ul>
                {problems.slice(1, 6).map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
                {problems.length > 6 ? <li>{`and ${problems.length - 6} more`}</li> : null}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
