import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PORT,
  RECONNECT_BACKOFF_MIN_MS,
  encodePtyFrame,
  encodeServerMessage,
  type ClientMessage,
} from '@augdeck/shared';
import { daemonWsUrl, WsClient } from '../src/state/ws-client';

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static readonly all: FakeSocket[] = [];

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState: number = FakeSocket.CONNECTING;
  binaryType = 'blob';
  readonly sent: string[] = [];

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  send(raw: string): void {
    this.sent.push(raw);
  }

  close(): void {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.();
  }

  open(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  types(): string[] {
    return this.sent.map((raw) => (JSON.parse(raw) as ClientMessage).t);
  }
}

function newClient(lastSeq: () => number = () => 0) {
  const invalid: string[] = [];
  const statuses: string[] = [];
  const frames: Array<{ streamId: number; payload: Uint8Array }> = [];
  const client = new WsClient({
    url: 'ws://127.0.0.1:1/ws',
    onMessage: () => {},
    onStatus: (status) => statuses.push(status),
    getLastSeq: lastSeq,
    onPtyFrame: (streamId, payload) => frames.push({ streamId, payload }),
    onInvalid: (error) => invalid.push(error),
  });
  return { client, invalid, statuses, frames };
}

afterEach(() => {
  FakeSocket.all.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('ws client queue', () => {
  it('queues while offline, drops keystrokes and flushes on open', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const { client, statuses } = newClient(() => 12);
    client.connect();

    client.send('session.create', { cwd: '/tmp/api' });
    client.send('pty.input', { sid: 's_1', dataB64: 'aGk=' });
    expect(client.queueLength).toBe(1);

    const socket = FakeSocket.all[0] as FakeSocket;
    expect(socket.binaryType).toBe('arraybuffer');
    expect(socket.sent).toHaveLength(0);

    socket.open();
    expect(socket.types()).toEqual(['hello.client', 'session.create']);
    expect(client.queueLength).toBe(0);
    expect(JSON.parse(socket.sent[0] as string).data).toEqual({ lastSeq: 12 });
    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('reconnects with backoff and replays the queue after the gap', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    let lastSeq = 0;
    const { client, statuses } = newClient(() => lastSeq);
    client.connect();
    const first = FakeSocket.all[0] as FakeSocket;
    first.open();

    lastSeq = 40;
    first.close();
    expect(statuses.at(-1)).toBe('closed');
    client.send('session.focus', { sid: 's_1' });

    vi.advanceTimersByTime(RECONNECT_BACKOFF_MIN_MS);
    const second = FakeSocket.all[1] as FakeSocket;
    second.open();

    expect(second.types()).toEqual(['hello.client', 'session.focus']);
    expect(JSON.parse(second.sent[0] as string).data).toEqual({ lastSeq: 40 });
    client.close();
  });
});

describe('ws client frames', () => {
  it('routes binary pty frames and reports invalid payloads', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const { client, frames, invalid } = newClient();
    client.connect();
    const socket = FakeSocket.all[0] as FakeSocket;
    socket.open();

    const frame = encodePtyFrame(7, new TextEncoder().encode('out'));
    socket.onmessage?.({ data: frame.buffer as ArrayBuffer });
    expect(frames).toHaveLength(1);
    expect(frames[0]?.streamId).toBe(7);
    expect(new TextDecoder().decode(frames[0]?.payload)).toBe('out');

    socket.onmessage?.({ data: new Uint8Array([0x99, 0, 1, 2]).buffer as ArrayBuffer });
    expect(invalid).toEqual(['invalid pty frame']);

    socket.onmessage?.({ data: '{"nope":true}' });
    expect(invalid).toHaveLength(2);

    socket.onmessage?.({
      data: encodeServerMessage('pong', {}, 3, 1754150400000),
    });
    expect(invalid).toHaveLength(2);
    client.close();
  });
});

describe('daemon url (F26)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('follows the origin that served the page, so a daemon off the default port still connects', () => {
    vi.stubEnv('DEV', false);
    vi.stubGlobal('location', { host: '127.0.0.1:7996' });
    expect(daemonWsUrl()).toBe('ws://127.0.0.1:7996/ws');
  });

  it('keeps the configured port in dev, where the page comes from vite and not from the daemon', () => {
    vi.stubEnv('DEV', true);
    vi.stubGlobal('location', { host: '127.0.0.1:5173' });
    expect(daemonWsUrl()).toBe(`ws://127.0.0.1:${DEFAULT_PORT}/ws`);
  });
});
