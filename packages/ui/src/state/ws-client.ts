import {
  DEFAULT_PORT,
  RECONNECT_BACKOFF_MAX_MS,
  RECONNECT_BACKOFF_MIN_MS,
  decodePtyFrame,
  encodeClientMessage,
  parseServerMessage,
  type ClientData,
  type ClientMessageType,
  type ServerMessage,
} from '@augdeck/shared';

export type ConnectionStatus = 'connecting' | 'open' | 'closed';

/** Keystrokes are worthless once the socket is gone; everything else waits for the reconnect. */
const DROPPED_WHILE_OFFLINE: ClientMessageType = 'pty.input';
const SEND_QUEUE_LIMIT = 200;

export function nextBackoffMs(attempt: number): number {
  const delay = RECONNECT_BACKOFF_MIN_MS * 2 ** Math.max(0, attempt);
  return Math.min(delay, RECONNECT_BACKOFF_MAX_MS);
}

/**
 * In production the daemon serves this bundle, so the origin that delivered the page IS the daemon
 * — a port baked at build time would break every daemon not on `DEFAULT_PORT` (F26). In dev the
 * page comes from vite instead, and only there is the port ours to guess.
 */
function daemonHost(): string {
  if (import.meta.env?.DEV !== true) return globalThis.location.host;
  const port = import.meta.env?.VITE_AUGDECK_PORT ?? String(DEFAULT_PORT);
  return `127.0.0.1:${port}`;
}

export function daemonWsUrl(): string {
  return `ws://${daemonHost()}/ws`;
}

export interface WsClientOptions {
  url?: string;
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: ConnectionStatus) => void;
  getLastSeq: () => number;
  onPtyFrame?: (streamId: number, payload: Uint8Array) => void;
  onInvalid?: (error: string) => void;
}

/** Single multiplexed C1 connection: text envelopes in both directions, binary PTY frames in. */
export class WsClient {
  private socket: WebSocket | null = null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private readonly queue: string[] = [];

  constructor(private readonly options: WsClientOptions) {}

  connect(): void {
    this.stopped = false;
    this.open();
  }

  get queueLength(): number {
    return this.queue.length;
  }

  private open(): void {
    this.options.onStatus('connecting');
    const socket = new WebSocket(this.options.url ?? daemonWsUrl());
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.options.onStatus('open');
      this.send('hello.client', { lastSeq: this.options.getLastSeq() });
      this.flushQueue();
    };

    socket.onmessage = (event) => {
      if (typeof event.data === 'string') {
        this.onText(event.data);
        return;
      }
      if (event.data instanceof ArrayBuffer) this.onBinary(new Uint8Array(event.data));
    };

    socket.onclose = () => {
      this.socket = null;
      this.options.onStatus('closed');
      this.scheduleReconnect();
    };

    socket.onerror = () => socket.close();
  }

  private onText(raw: string): void {
    const parsed = parseServerMessage(raw);
    if (!parsed.ok) {
      this.options.onInvalid?.(parsed.error);
      return;
    }
    this.options.onMessage(parsed.value);
  }

  private onBinary(frame: Uint8Array): void {
    const decoded = decodePtyFrame(frame);
    if (decoded === null) {
      this.options.onInvalid?.('invalid pty frame');
      return;
    }
    this.options.onPtyFrame?.(decoded.streamId, decoded.payload);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.retryTimer !== null) return;
    const delay = nextBackoffMs(this.attempt);
    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, delay);
  }

  private flushQueue(): void {
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    for (const raw of this.queue.splice(0)) socket.send(raw);
  }

  send<T extends ClientMessageType>(t: T, data: ClientData[T]): void {
    const raw = encodeClientMessage(t, data, Date.now());
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(raw);
      return;
    }
    if (t === DROPPED_WHILE_OFFLINE) return;
    if (this.queue.length >= SEND_QUEUE_LIMIT) this.queue.shift();
    this.queue.push(raw);
  }

  close(): void {
    this.stopped = true;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.queue.length = 0;
    this.socket?.close();
    this.socket = null;
  }
}
