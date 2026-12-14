import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { CANVAS_COMMENTS_MAX, type PanelContent } from '@augdeck/shared';
import { actions, canvasAskKey, panelKey, useAugDeckStore } from '../../../state';
import { Board, type BoardReport, type Pin } from './Board';
import { fit, nextStop, pan, wheelPixels, wheelZoom, zoomAt, type Camera, type Size } from './camera';
import { CommentBox } from './CommentBox';
import { PendingList } from './PendingList';
import { addStep, makeComment, type Pending, type Step, type Target } from './comments';
import { bounds, placeBoards, placeRows, type Placed, type Rect } from './layout';
import { knobValues, linkTarget, parseDesign, type Design } from './parse';
import { Toolbar } from './Toolbar';

type CanvasContent = PanelContent['canvas'];

/** Knob values by scope: `''` for the file's, a board id for that board's. */
type Chosen = Record<string, Record<string, string>>;

/** The viewer's own state per panel, kept while the panel lives; a new path starts over. */
interface Memory {
  path: string;
  camera: Camera | null;
  chosen: Chosen;
  comments: Pending[];
  trail: string[];
  /** The `canvas.send` waiting for its answer, and which comments it carries. */
  sending: Sending | null;
}

interface Sending {
  reqId: string;
  ids: number[];
}

/** A pick waiting for its body. */
interface Draft {
  board: string;
  target: Target | null;
  rect: Rect | null;
}

const memory = new Map<string, Memory>();
const NO_PINS: Pin[] = [];
let nextComment = 0;

const HOME: Camera = { x: 0, y: 0, zoom: 1 };

const PROBLEM: Record<'file' | 'folder', Record<NonNullable<CanvasContent['problem']>, string>> = {
  file: {
    missing: 'The file is gone: showing the last render. Writing it again brings it back.',
    too_large: 'The file is over 512 KB: showing the last render.',
    no_boards: 'The file has no board (<template data-board="id">): showing the last render.',
  },
  folder: {
    missing: 'The folder is gone: showing the last render. Writing a page again brings it back.',
    too_large: 'The pages and stylesheets are over 1 MB: showing the last render.',
    no_boards: 'The folder has no page (.html): showing the last render.',
  },
};

export function Canvas({ content, panelId, sid }: { content: CanvasContent; panelId: string; sid: string }): JSX.Element {
  const key = panelKey(sid, panelId);
  const [remembered] = useState(() => {
    const kept = memory.get(key);
    return kept?.path === content.path ? kept : null;
  });
  const [camera, setCamera] = useState<Camera | null>(remembered?.camera ?? null);
  const [chosen, setChosen] = useState<Chosen>(remembered?.chosen ?? {});
  const [comments, setComments] = useState<Pending[]>(remembered?.comments ?? []);
  const [trail, setTrail] = useState<string[]>(remembered?.trail ?? []);
  const [sending, setSending] = useState<Sending | null>(remembered?.sending ?? null);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);
  const working = useAugDeckStore((s) => s.sessions.get(sid)?.state === 'working');
  const sendAsk = useAugDeckStore((s) => s.canvasAsks.get(canvasAskKey(sid, panelId, 'send')));
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    memory.set(key, { path: content.path, camera, chosen, comments, trail, sending });
  }, [key, content.path, camera, chosen, comments, trail, sending]);
  useEffect(
    () => () => {
      if (!useAugDeckStore.getState().panels.has(key)) memory.delete(key);
    },
    [key],
  );

  // A page whose text did not change is not parsed again and keeps its board.
  const lastGood = useRef<Design | null>(null);
  const design = useMemo(
    () => parseDesign({ html: content.html, pages: content.pages, styles: content.styles }, lastGood.current),
    [content.html, content.pages, content.styles],
  );
  if (design.boards.length > 0) lastGood.current = design;
  const shown = design.boards.length > 0 ? design : (lastGood.current ?? design);

  const placed = useMemo(() => (shown.folder ? placeRows(shown.boards) : placeBoards(shown.boards)), [shown]);
  const places = useMemo(() => new Map<string, Placed>(placed.map((p) => [p.id, p])), [placed]);
  const fileValues = useMemo(() => knobValues(shown.knobs, chosen['']), [shown, chosen]);
  const boardValues = useMemo(
    () =>
      new Map(
        shown.boards.map((b) => [
          b.id,
          { ...Object.fromEntries(b.fileKnobs.map((name) => [name, fileValues[name] ?? ''])), ...knobValues(b.knobs, chosen[b.id]) },
        ]),
      ),
    [shown, chosen, fileValues],
  );

  const view = camera ?? HOME;
  const latest = useRef({ view, size, places, picking, folder: shown.folder });
  latest.current = { view, size, places, picking, folder: shown.folder };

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

  const step = useCallback((next: Step): void => setTrail((current) => addStep(current, next)), []);

  const onReport = useCallback(
    (id: string, report: BoardReport): void => {
      const { view: at, size: room, places: all, picking: picks, folder } = latest.current;
      switch (report.type) {
        case 'canvas:link': {
          const board = linkTarget(report.href, id, folder);
          const target = board === null ? undefined : all.get(board);
          if (board === null || target === undefined) return;
          step({ kind: 'open', board });
          if (room.w > 0 && room.h > 0) setCamera(fit(target, room));
          return;
        }
        case 'canvas:click':
          step({ kind: 'click', text: report.text });
          return;
        case 'restarted':
          step({ kind: 'restart', board: id });
          return;
        case 'canvas:picked':
        case 'title':
          if (!picks) return;
          setPicking(false);
          setDraft(
            report.type === 'canvas:picked' && report.tag !== undefined
              ? {
                  board: id,
                  target: { tag: report.tag, ...(report.text === undefined ? {} : { text: report.text }) },
                  rect: report.rect,
                }
              : { board: id, target: null, rect: null },
          );
          return;
        case 'canvas:wheel': {
          const place = all.get(id);
          if (place === undefined) return;
          wheel(report.dx, report.dy, report.mode, report.zoom, at.x + (place.x + report.x) * at.zoom, at.y + (place.y + report.y) * at.zoom);
        }
      }
    },
    [wheel, step],
  );

  // React's wheel listener is passive: only a native one may keep the panel from scrolling.
  useEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      wheel(event.deltaX, event.deltaY, event.deltaMode, event.ctrlKey || event.metaKey, event.clientX - rect.left, event.clientY - rect.top);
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
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const [a, b] = [...pointers.current.values()];
    if (a !== undefined && b !== undefined) {
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const before = spread.current;
      spread.current = distance;
      if (before === null || before <= 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const px = (a.x + b.x) / 2 - rect.left;
      const py = (a.y + b.y) / 2 - rect.top;
      setCamera((current) => zoomAt(current ?? HOME, (current ?? HOME).zoom * (distance / before), px, py));
      return;
    }
    setCamera((current) => pan(current ?? HOME, event.clientX - last.x, event.clientY - last.y));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>): void => {
    pointers.current.delete(event.pointerId);
    spread.current = null;
    if (pointers.current.size === 0) setDragging(false);
  };

  const choose = useCallback(
    (scope: string, name: string, value: string): void => {
      setChosen((current) => ({ ...current, [scope]: { ...current[scope], [name]: value } }));
      step({ kind: 'knob', name, value });
    },
    [step],
  );
  const chooseFile = useCallback((name: string, value: string): void => choose('', name, value), [choose]);

  const stopCommenting = (): void => {
    setPicking(false);
    setDraft(null);
  };

  const addComment = (body: string): void => {
    if (draft === null) return;
    const comment = makeComment({
      board: draft.board,
      target: draft.target,
      body,
      knobs: boardValues.get(draft.board) ?? fileValues,
      trail,
    });
    if (comment === null) return;
    nextComment += 1;
    setComments((current) => [...current, { id: nextComment, comment, rect: draft.rect }].slice(0, CANVAS_COMMENTS_MAX));
    setDraft(null);
  };

  const sendComments = (): void => {
    if (comments.length === 0) return;
    const reqId = actions.sendCanvas(
      sid,
      panelId,
      comments.map((pending) => pending.comment),
    );
    setSending({ reqId, ids: comments.map((pending) => pending.id) });
  };

  // `.ok` takes out what was sent, and the trail with it; a refusal keeps both.
  const waiting = sending !== null && sendAsk?.reqId === sending.reqId && sendAsk.status === 'pending';
  useEffect(() => {
    if (sending === null || waiting) return;
    if (sendAsk?.reqId === sending.reqId && sendAsk.status === 'ok') {
      const sent = new Set(sending.ids);
      setComments((current) => current.filter((pending) => !sent.has(pending.id)));
      setTrail([]);
    }
    setSending(null);
  }, [sendAsk, sending, waiting]);

  const pins = useMemo(() => {
    const byBoard = new Map<string, Pin[]>();
    comments.forEach((pending, index) => {
      const list = byBoard.get(pending.comment.board) ?? [];
      list.push({ n: index + 1, rect: pending.rect });
      byBoard.set(pending.comment.board, list);
    });
    return byBoard;
  }, [comments]);
  const titles = useMemo(() => new Map(shown.boards.map((b) => [b.id, b.title])), [shown]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || (!picking && draft === null)) return;
    event.preventDefault();
    stopCommenting();
  };

  const notes = content.notes ?? [];
  const problems =
    content.problem === undefined
      ? [...notes, ...design.problems]
      : [
          PROBLEM[shown.folder ? 'folder' : 'file'][content.problem],
          ...notes,
          ...(design.boards.length > 0 ? design.problems : []),
        ];

  const layer = {
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
    '--canvas-zoom': view.zoom,
  } as CSSProperties;

  return (
    // Focusable, so a press on nothing focusable in it keeps the keys here (`esc` included), not
    // on whatever held them before or on dockview's focusable container around the panel.
    <div className="canvas" data-testid="panel-canvas" data-picking={picking} tabIndex={-1} onKeyDown={onKeyDown}>
      <Toolbar
        zoom={view.zoom}
        onStep={(direction) =>
          setCamera((current) => {
            const from = current ?? HOME;
            return zoomAt(from, nextStop(from.zoom, direction), size.w / 2, size.h / 2);
          })
        }
        onFit={fitAll}
        onActual={() => setCamera((current) => zoomAt(current ?? HOME, 1, size.w / 2, size.h / 2))}
        knobs={shown.knobs}
        values={fileValues}
        onKnob={chooseFile}
        working={working}
        commenting={picking || draft !== null}
        canComment={comments.length < CANVAS_COMMENTS_MAX}
        onComment={() => (picking || draft !== null ? stopCommenting() : setPicking(true))}
        sid={sid}
        panelId={panelId}
        content={content}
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
                picking={picking}
                pins={pins.get(board.id) ?? NO_PINS}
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
      {draft === null ? null : (
        <CommentBox
          title={titles.get(draft.board) ?? draft.board}
          target={draft.target}
          onComment={addComment}
          onCancel={stopCommenting}
        />
      )}
      {comments.length === 0 ? null : (
        <PendingList
          comments={comments}
          titles={titles}
          pending={waiting}
          refused={sendAsk?.status === 'refused' ? (sendAsk.msg ?? sendAsk.code ?? null) : null}
          onDelete={(id) => setComments((current) => current.filter((pending) => pending.id !== id))}
          onSend={sendComments}
        />
      )}
    </div>
  );
}
