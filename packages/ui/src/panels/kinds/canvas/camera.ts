import type { Rect } from './layout';

/** A canvas point p is drawn at `p * zoom + (x, y)` in the viewport. */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface Size {
  w: number;
  h: number;
}

/** F45. */
export const ZOOM_MIN = 0.05;
export const ZOOM_MAX = 4;
/** Room around a fitted rectangle, in viewport px: a board's title sits above it. */
export const FIT_PADDING = 48;
/** Per wheel pixel; a trackpad pinch arrives as a ctrl+wheel with small deltas. */
const WHEEL_RATE = 0.01;
const LINE_PX = 16;

export const clampZoom = (zoom: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));

export function pan(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}

/** Keeps the canvas point under (px, py) where it is. */
export function zoomAt(camera: Camera, zoom: number, px: number, py: number): Camera {
  const next = clampZoom(zoom);
  const ratio = next / camera.zoom;
  return { x: px - (px - camera.x) * ratio, y: py - (py - camera.y) * ratio, zoom: next };
}

/** The whole rectangle in view and centred; never larger than 100 %, so text keeps its size. */
export function fit(rect: Rect, view: Size, padding = FIT_PADDING): Camera {
  const room = { w: Math.max(view.w - 2 * padding, 1), h: Math.max(view.h - 2 * padding, 1) };
  const zoom = clampZoom(Math.min(1, room.w / Math.max(rect.w, 1), room.h / Math.max(rect.h, 1)));
  return {
    x: view.w / 2 - (rect.x + rect.w / 2) * zoom,
    y: view.h / 2 - (rect.y + rect.h / 2) * zoom,
    zoom,
  };
}

/** `WheelEvent.deltaMode`: 0 px, 1 lines, 2 pages. */
export function wheelPixels(delta: number, mode: number, page: number): number {
  if (mode === 1) return delta * LINE_PX;
  if (mode === 2) return delta * page;
  return delta;
}

export function wheelZoom(camera: Camera, deltaPx: number, px: number, py: number): Camera {
  return zoomAt(camera, camera.zoom * Math.exp(-deltaPx * WHEEL_RATE), px, py);
}
