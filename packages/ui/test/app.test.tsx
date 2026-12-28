// Must come first: App mounts the shell, which mounts the real xterm.
import './terminal/harness';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encodeServerMessage,
  RECONNECT_BACKOFF_MAX_MS,
  type FeedbackItem,
  type ServerData,
  type ServerMessageType,
} from '@augdeck/shared';
import { App } from '../src/App';
import { makeFeedbackItem } from '../src/shell/__fixtures__/fakeServices';
import { stopClient, useAugDeckStore } from '../src/state/store';
import { leader, resetShell } from './shell/harness';

class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

class FakeSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static last: FakeSocket | null = null;

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = FakeSocket.OPEN;
  binaryType = 'blob';
  readonly sent: string[] = [];

  constructor(readonly url: string) {
    FakeSocket.last = this;
  }

  send(raw: string): void {
    this.sent.push(raw);
  }

  close(): void {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.();
  }
}

afterEach(() => {
  cleanup();
  stopClient();
  useAugDeckStore.getState().reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function boot(): void {
  resetShell();
  vi.stubGlobal('WebSocket', FakeSocket);
  render(<App />);
}

function connect(): FakeSocket {
  const socket = FakeSocket.last;
  if (!socket) throw new Error('client never opened a socket');
  act(() => socket.onopen?.());
  return socket;
}

function receive<T extends ServerMessageType>(socket: FakeSocket, t: T, data: ServerData[T], seq: number): void {
  act(() => socket.onmessage?.({ data: encodeServerMessage(t, data, seq, 1754150400000) }));
}

function hello(
  socket: FakeSocket,
  keybindings: ServerData['hello']['keybindings'],
  feedback: FeedbackItem[] = [],
): void {
  receive(socket, 'hello', {
    serverVersion: '0.1.0',
    daemonId: 'd1',
    hostName: 'test-host',
    seq: 1,
    sessions: [],
    groups: [],
    panels: [],
    layouts: [],
    keybindings,
    feedback,
    glossaries: [],
  }, 1);
}

function zen(): string | undefined {
  return screen.getByTestId('shell').dataset['zen'];
}

describe('App', () => {
  it('shows the connection state and session count', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    render(<App />);

    expect(screen.getByTestId('status').textContent).toBe('connecting… · 0 sessions');

    const socket = FakeSocket.last;
    if (!socket) throw new Error('client never opened a socket');
    expect(socket.url).toContain('/ws');

    act(() => socket.onopen?.());
    expect(screen.getByTestId('status').textContent).toBe('connected · 0 sessions');

    // The empty window asks what is open elsewhere (F47), after the handshake.
    expect(socket.sent.map((raw) => (JSON.parse(raw) as { t: string }).t)).toEqual(['hello.client', 'session.live']);

    act(() =>
      socket.onmessage?.({
        data: encodeServerMessage(
          'hello',
          {
            serverVersion: '0.1.0',
      daemonId: 'd1',
      hostName: 'test-host',
            seq: 1,
            sessions: [],
            groups: [],
            panels: [],
            layouts: [],
            keybindings: null,
            feedback: [],
            glossaries: [],
          },
          1,
          1754150400000,
        ),
      }),
    );
    expect(screen.getByTestId('status').textContent).toContain('augdeckd 0.1.0');

    act(() => socket.close());
    expect(screen.getByTestId('status').textContent).toContain('disconnected · 0 sessions');
    expect(screen.getByTestId('shell')).toBeTruthy();
  });

  it('shows a daemon error in the status pill', () => {
    boot();
    const socket = connect();
    hello(socket, null);

    receive(socket, 'error', { code: 'unknown_session', msg: 'unknown session s9' }, 2);

    expect(screen.getByTestId('status').textContent).toContain('unknown session s9');
  });
});

describe('keybindings.json overrides', () => {
  it('applies the overrides from hello and follows a new hello after a reconnect', () => {
    vi.useFakeTimers();
    boot();
    const first = connect();
    hello(first, { bindings: { 'toggle.zen': 'y' } });

    leader('z');
    expect(zen()).toBe('false');
    leader('y');
    expect(zen()).toBe('true');

    act(() => first.close());
    act(() => vi.advanceTimersByTime(RECONNECT_BACKOFF_MAX_MS));
    const second = connect();
    expect(second).not.toBe(first);
    hello(second, null);

    leader('y');
    expect(zen()).toBe('true');
    leader('z');
    expect(zen()).toBe('false');
  });

  it('keeps the default chords when the file is unusable', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    boot();
    hello(connect(), { leader: 'ctrl+q', bindings: { 'toggle.zen': 42 } });

    leader('z');

    expect(zen()).toBe('true');
    expect(warn).toHaveBeenCalledWith('keybindings.json ignored:', expect.any(String));
  });
});

describe('F35 reports to file', () => {
  const GAUGE = makeFeedbackItem({ id: 'aaaa000000000001', summary: 'no circular gauge component', createdAt: 2 });
  const IDS = makeFeedbackItem({ id: 'bbbb000000000002', summary: 'panel ids are not listed', createdAt: 1 });

  function status(): string {
    return screen.getByTestId('status').textContent ?? '';
  }

  it('counts the pending reports in the status line, and shows nothing without one', () => {
    boot();
    const socket = connect();
    hello(socket, null, [GAUGE, IDS]);
    expect(status()).toBe('connected · 0 sessions · augdeckd 0.1.0 · 2 reports to file');

    receive(socket, 'feedback.removed', { id: IDS.id }, 2);
    expect(status()).toBe('connected · 0 sessions · augdeckd 0.1.0 · 1 report to file');

    receive(socket, 'feedback.removed', { id: GAUGE.id }, 3);
    expect(status()).toBe('connected · 0 sessions · augdeckd 0.1.0');
    expect(screen.queryByTestId('feedback-count')).toBeNull();

    receive(socket, 'feedback.upsert', { item: IDS }, 4);
    expect(status()).toBe('connected · 0 sessions · augdeckd 0.1.0 · 1 report to file');
  });

  it('opens the list from the status line, sends the outcome over the socket and waits for the daemon', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    boot();
    const socket = connect();
    hello(socket, null, [GAUGE, IDS]);

    fireEvent.click(screen.getByTestId('feedback-count'));
    const dialog = screen.getByTestId('feedback');
    expect(within(dialog).getAllByRole('listitem').map((row) => row.dataset['testid'])).toEqual([
      `feedback-row-${GAUGE.id}`,
      `feedback-row-${IDS.id}`,
    ]);

    const sentBefore = socket.sent.length;
    fireEvent.click(within(screen.getByTestId(`feedback-row-${GAUGE.id}`)).getByRole('button', { name: 'Review on GitHub' }));
    expect(open).toHaveBeenCalledWith(GAUGE.issueUrl, '_blank', 'noopener,noreferrer');
    fireEvent.click(within(screen.getByTestId(`feedback-row-${IDS.id}`)).getByRole('button', { name: 'Dismiss' }));
    const sent = socket.sent.slice(sentBefore).map((raw) => JSON.parse(raw) as { t: string; data: unknown });
    expect(sent).toEqual([
      expect.objectContaining({ t: 'feedback.resolve', data: { id: GAUGE.id, outcome: 'opened' } }),
      expect.objectContaining({ t: 'feedback.resolve', data: { id: IDS.id, outcome: 'dismissed' } }),
    ]);

    // Not optimistic: both rows stay until the daemon says they left.
    expect(screen.getByTestId(`feedback-row-${GAUGE.id}`)).toBeTruthy();
    expect(screen.getByTestId(`feedback-row-${IDS.id}`)).toBeTruthy();
    expect(status()).toContain('2 reports to file');

    receive(socket, 'feedback.removed', { id: GAUGE.id }, 2);
    expect(screen.queryByTestId(`feedback-row-${GAUGE.id}`)).toBeNull();
    expect(screen.getByTestId(`feedback-row-${IDS.id}`)).toBeTruthy();
    receive(socket, 'feedback.removed', { id: IDS.id }, 3);
    expect(within(screen.getByTestId('feedback')).getByText('no reports to file')).toBeTruthy();
    expect(screen.queryByTestId('feedback-count')).toBeNull();
  });
});
