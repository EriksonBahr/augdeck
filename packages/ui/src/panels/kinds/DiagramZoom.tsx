import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX, type PointerEvent } from 'react';

/** C6 4.2.0 (F40). */
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
const STEP = 1.25;
/** Per wheel pixel; a pinch arrives as a ctrl+wheel with small deltas. */
const WHEEL_RATE = 0.01;

export const clampScale = (scale: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** As before zoom existed: the natural size, shrunk to the width when it is wider. */
export function fitScale(available: number, natural: number): number {
  return clampScale(Math.min(1, Math.max(available, 0) / natural));
}

interface Size {
  width: number;
  height: number;
}

/** mermaid sizes its drawing with a viewBox and `width="100%"`, so the viewBox is the natural size. */
function naturalSize(svg: SVGSVGElement): Size | null {
  const box = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const width = box[2] ?? Number.parseFloat(svg.getAttribute('width') ?? '');
  const height = box[3] ?? Number.parseFloat(svg.getAttribute('height') ?? '');
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * A diagram that zooms and pans: the SVG itself is resized, never a bitmap, so text stays sharp.
 * Fitted it follows the width; zoomed it keeps its scale. A plain wheel is left to scroll.
 */
export function DiagramZoom({ svg, expanded }: { svg: string; expanded: boolean }): JSX.Element {
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [width, setWidth] = useState(0);
  // A fresh object per zoom, so the sizing effect runs even when the scale lands where it was.
  const [zoom, setZoom] = useState<{ scale: number } | null>(null);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const spread = useRef<number | null>(null);

  // A width of 0 is a viewport not laid out yet, not a narrow one.
  const fit = natural === null || width <= 0 ? 1 : fitScale(width - 2, natural.width);
  const scale = zoom?.scale ?? fit;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  useLayoutEffect(() => {
    const drawing = canvas.current?.querySelector('svg');
    setNatural(drawing instanceof SVGSVGElement ? naturalSize(drawing) : null);
  }, [svg]);

  // `expanded`: the host covers the window, a width no observer may have reported yet.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const read = (): void => setWidth(element.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  useLayoutEffect(() => {
    const drawing = canvas.current?.querySelector('svg');
    const element = viewport.current;
    if (!(drawing instanceof SVGSVGElement) || natural === null || element === null) return;
    drawing.style.maxWidth = 'none';
    drawing.style.width = `${natural.width * scale}px`;
    drawing.style.height = `${natural.height * scale}px`;
    const scroll = pendingScroll.current;
    if (scroll === null) return;
    pendingScroll.current = null;
    element.scrollLeft = scroll.left;
    element.scrollTop = scroll.top;
  }, [svg, natural, scale, zoom]);

  /**
   * Keeps the point under (x, y), in viewport pixels, where it is. Several calls may land before
   * the next render (a pinch sends many wheel events a frame): each starts from the last one's result.
   */
  const zoomAt = useCallback((next: number, x: number, y: number): void => {
    const element = viewport.current;
    if (element === null) return;
    const before = scaleRef.current;
    const after = clampScale(next);
    if (after === before) return;
    const from = pendingScroll.current ?? { left: element.scrollLeft, top: element.scrollTop };
    pendingScroll.current = {
      left: ((from.left + x) / before) * after - x,
      top: ((from.top + y) / before) * after - y,
    };
    scaleRef.current = after;
    setZoom({ scale: after });
  }, []);

  const toFit = (): void => {
    const element = viewport.current;
    if (zoom === null && element !== null) {
      element.scrollLeft = 0;
      element.scrollTop = 0;
      return;
    }
    pendingScroll.current = { left: 0, top: 0 };
    setZoom(null);
  };

  const fromCentre = (factor: number): void => {
    const element = viewport.current;
    if (element === null) return;
    zoomAt(scaleRef.current * factor, element.clientWidth / 2, element.clientHeight / 2);
  };

  // React's wheel listener is passive: only a native one may keep the page from scrolling.
  useEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomAt(scaleRef.current * Math.exp(-event.deltaY * WHEEL_RATE), event.clientX - rect.left, event.clientY - rect.top);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    // The viewport itself under the pointer is its scrollbar.
    if (event.button !== 0 || event.target === event.currentTarget) return;
    const element = event.currentTarget;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    element.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    if (pointers.current.size > 1) {
      drag.current = null;
      spread.current = null;
      return;
    }
    drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const [a, b] = [...pointers.current.values()];
    if (a !== undefined && b !== undefined) {
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const last = spread.current;
      spread.current = distance;
      if (last === null || last <= 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      zoomAt(scaleRef.current * (distance / last), (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
      return;
    }
    const start = drag.current;
    if (start === null) return;
    event.currentTarget.scrollLeft = start.left - (event.clientX - start.x);
    event.currentTarget.scrollTop = start.top - (event.clientY - start.y);
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>): void => {
    pointers.current.delete(event.pointerId);
    spread.current = null;
    drag.current = null;
  };

  return (
    <div className="diagram-zoom" data-testid="diagram-zoom">
      <div className="diagram-toolbar" role="toolbar" aria-label="Zoom">
        <button type="button" aria-label="Zoom out" disabled={scale <= MIN_SCALE} onClick={() => fromCentre(1 / STEP)}>
          −
        </button>
        <span className="diagram-scale" data-testid="diagram-scale">
          {Math.round(scale * 100)}%
        </span>
        <button type="button" aria-label="Zoom in" disabled={scale >= MAX_SCALE} onClick={() => fromCentre(STEP)}>
          +
        </button>
        <button type="button" aria-pressed={zoom === null} onClick={toFit}>
          Fit
        </button>
      </div>
      <div
        ref={viewport}
        className="diagram-viewport"
        data-testid="diagram-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={toFit}
      >
        <div ref={canvas} className="diagram-canvas" data-testid="mermaid-svg" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </div>
  );
}
