import { vi, type MockInstance } from 'vitest';
import { actions, ptyStreams, useAugDeckStore } from '../../src/state';

/**
 * jsdom has no canvas, no WebGL and no ResizeObserver; xterm probes all three while its
 * modules evaluate. Import this file before anything that pulls in `@xterm/*` so the stubs
 * are installed first. `getContext` returns null for webgl, which is exactly the branch the
 * WebGL addon must survive with a DOM fallback.
 */

class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function fakeContext2d(): CanvasRenderingContext2D {
  const target: Record<string, unknown> = {
    measureText: (text: string) => ({
      width: text.length * 8,
      actualBoundingBoxAscent: 8,
      actualBoundingBoxDescent: 2,
    }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    canvas: { width: 800, height: 600 },
  };
  return new Proxy(target, {
    get: (obj, prop) => (prop in obj ? obj[prop as string] : () => undefined),
    set: (obj, prop, value) => {
      obj[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

/** Painting is out of scope here and xterm's frame callbacks outlive `dispose()` in jsdom. */
globalThis.requestAnimationFrame = (() => 0) as unknown as typeof requestAnimationFrame;
globalThis.cancelAnimationFrame = (() => undefined) as unknown as typeof cancelAnimationFrame;

globalThis.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => undefined,
  removeListener: () => undefined,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  dispatchEvent: () => false,
})) as unknown as typeof matchMedia;

HTMLCanvasElement.prototype.getContext = ((kind: string) =>
  kind === '2d' ? fakeContext2d() : null) as typeof HTMLCanvasElement.prototype.getContext;

export interface ActionSpies {
  attach: MockInstance<typeof actions.attach>;
  detach: MockInstance<typeof actions.detach>;
  input: MockInstance<typeof actions.input>;
  resize: MockInstance<typeof actions.resize>;
}

/** The C1 client→server surface (F03) is the only thing the terminal is allowed to call. */
export function spyActions(): ActionSpies {
  return {
    attach: vi.spyOn(actions, 'attach').mockImplementation(() => undefined),
    detach: vi.spyOn(actions, 'detach').mockImplementation(() => undefined),
    input: vi.spyOn(actions, 'input').mockImplementation(() => undefined),
    resize: vi.spyOn(actions, 'resize').mockImplementation(() => undefined),
  };
}

/**
 * xterm's Viewport syncs its scroll area from a 0ms timer set in its constructor; letting it
 * run before `dispose()` keeps it from reading a torn-down renderer.
 */
export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export function setConnection(status: 'connecting' | 'open' | 'closed'): void {
  useAugDeckStore.setState({ connection: status });
}

export const b64 = (text: string): string => btoa(text);

export function attached(sid: string, snapshot: string, cols = 80, rows = 24): void {
  ptyStreams.bindStream(1, sid);
  ptyStreams.emit({
    kind: 'attached',
    sid,
    streamId: 1,
    snapshotB64: b64(snapshot),
    cols,
    rows,
  });
}

export function ptyData(sid: string, text: string): void {
  ptyStreams.emit({ kind: 'data', sid, payload: new TextEncoder().encode(text) });
}

export function ptyGap(sid: string): void {
  ptyStreams.emit({ kind: 'gap', sid });
}

export function ptySnapshot(sid: string, snapshot: string): void {
  ptyStreams.emit({ kind: 'snapshot', sid, snapshotB64: b64(snapshot) });
}
