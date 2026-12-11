import { vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ServerData,
  type ServerMessage,
  type ServerMessageType,
} from '@augdeck/shared';
import { useAugDeckStore } from '../../src/state';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const FAVICON_DATA_URL = 'data:image/png;base64,STUB';

export interface Shown {
  title: string;
  body: string;
  tag: string;
  click: () => void;
  isClosed: () => boolean;
}

/** Every `new Notification(...)` the notifier made, in order. */
export const shown: Shown[] = [];

export class StubNotification {
  static permission: NotificationPermission = 'granted';
  static requestPermission = vi.fn(() => Promise.resolve(StubNotification.permission));

  onclick: (() => void) | null = null;
  private closed = false;

  constructor(title: string, options: NotificationOptions = {}) {
    shown.push({
      title,
      body: options.body ?? '',
      tag: options.tag ?? '',
      click: () => this.onclick?.(),
      isClosed: () => this.closed,
    });
  }

  close(): void {
    this.closed = true;
  }
}

export const canvasLog = { texts: [] as string[], fills: [] as string[], renders: 0 };
export const audioLog = { started: 0 };

function fakeContext(): CanvasRenderingContext2D {
  let fillStyle = '';
  const ctx = {
    get fillStyle(): string {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    clearRect: (): void => {},
    beginPath: (): void => {},
    arc: (): void => {},
    fill: (): void => {
      canvasLog.fills.push(fillStyle);
    },
    fillText: (text: string): void => {
      canvasLog.texts.push(text);
    },
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

class StubAudioContext {
  currentTime = 0;
  destination = {};

  createOscillator(): unknown {
    return {
      type: 'sine',
      frequency: { value: 0 },
      onended: null,
      connect: (): void => {},
      start: (): void => {
        audioLog.started += 1;
      },
      stop: (): void => {},
    };
  }

  createGain(): unknown {
    return { gain: { value: 0 }, connect: (): void => {} };
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** jsdom ships no 2D canvas, no Notification and no WebAudio: all three are stubbed here. */
export function resetHarness(): void {
  shown.length = 0;
  canvasLog.texts.length = 0;
  canvasLog.fills.length = 0;
  canvasLog.renders = 0;
  audioLog.started = 0;

  StubNotification.permission = 'granted';
  StubNotification.requestPermission.mockClear();
  StubNotification.requestPermission.mockImplementation(() =>
    Promise.resolve(StubNotification.permission),
  );
  vi.stubGlobal('Notification', StubNotification);
  vi.stubGlobal('AudioContext', StubAudioContext);

  HTMLCanvasElement.prototype.getContext = (() =>
    fakeContext()) as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toDataURL = (): string => {
    canvasLog.renders += 1;
    return FAVICON_DATA_URL;
  };

  localStorage.clear();
  document.title = 'AugDeck';
  document.getElementById('augdeck-favicon')?.remove();
  useAugDeckStore.getState().reset();
}

export function setWindowState(state: { hidden: boolean; focused: boolean }): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state.hidden });
  document.hasFocus = (): boolean => state.focused;
}

export const favicon = (): HTMLLinkElement | null =>
  document.getElementById('augdeck-favicon') as HTMLLinkElement | null;

let seq = 0;

export function push<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
  seq += 1;
  useAugDeckStore
    .getState()
    .apply({ v: PROTOCOL_VERSION, seq, ts: seq, t, data } as unknown as ServerMessage);
}

/** Notification permission resolves on the microtask queue, so tests must let it settle. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}
