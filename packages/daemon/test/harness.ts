import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import {
  decodePtyFrame,
  encodeClientMessage,
  parseServerMessage,
  type ClientData,
  type ClientMessageType,
  type ServerMessage,
} from '@augdeck/shared';
import { createBus, type Bus } from '../src/bus/index.js';
import { createSessionRegistry, SessionRegistry } from '../src/state/index.js';
import type { SessionRegistryLike } from '../src/seams.js';
import { FakePty } from './fakes.js';

export const TEST_VERSION = '0.0.0-test';

export interface Harness {
  bus: Bus;
  pty: FakePty;
  registry: SessionRegistryLike;
  port: number;
  close(): Promise<void>;
}

export interface HarnessOptions {
  /** Resolve the registry through the `state/index.ts` singleton instead of injecting it. */
  singletonRegistry?: boolean;
}

/** Mirrors the wiring `server.ts` does, without booting hono/hooks/mcp. */
export async function startBus(options: HarnessOptions = {}): Promise<Harness> {
  const pty = new FakePty();
  const registry = options.singletonRegistry ? createSessionRegistry() : new SessionRegistry();
  const bus = options.singletonRegistry
    ? createBus({ version: TEST_VERSION, pty })
    : createBus({ version: TEST_VERSION, pty, registry });

  bus.snapshotProvider('sessions', () => registry.list());
  registry.onUpsert((session) => bus.publish('session.upsert', { session }));
  registry.onRemoved((sid) => bus.publish('session.removed', { sid }));

  const server: Server = createServer();
  bus.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    bus,
    pty,
    registry,
    port,
    async close() {
      await bus.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

export class Inbox {
  readonly messages: ServerMessage[] = [];
  readonly frames: Array<{ streamId: number; payload: Uint8Array }> = [];
  readonly invalid: string[] = [];
  private readonly waiters: Array<() => void> = [];

  constructor(readonly socket: WebSocket) {
    socket.on('message', (raw: Buffer, isBinary: boolean) => {
      if (isBinary) {
        const decoded = decodePtyFrame(new Uint8Array(raw));
        if (decoded) this.frames.push({ streamId: decoded.streamId, payload: decoded.payload });
      } else {
        const parsed = parseServerMessage(String(raw));
        if (parsed.ok) this.messages.push(parsed.value);
        else this.invalid.push(parsed.error);
      }
      for (const notify of this.waiters.splice(0)) notify();
    });
  }

  send<T extends ClientMessageType>(t: T, data: ClientData[T]): void {
    this.socket.send(encodeClientMessage(t, data, Date.now()));
  }

  sendRaw(raw: string): void {
    this.socket.send(raw);
  }

  receivedBytes(): number {
    return this.frames.reduce((total, frame) => total + frame.payload.byteLength, 0);
  }

  types(): string[] {
    return this.messages.map((m) => m.t);
  }

  async waitFor(
    predicate: (message: ServerMessage) => boolean,
    timeoutMs = 10_000,
  ): Promise<ServerMessage> {
    const deadline = Date.now() + timeoutMs;
    let cursor = 0;
    for (;;) {
      while (cursor < this.messages.length) {
        const message = this.messages[cursor] as ServerMessage;
        cursor += 1;
        if (predicate(message)) return message;
      }
      await this.tick(deadline - Date.now());
    }
  }

  async waitForType(t: ServerMessage['t'], timeoutMs = 10_000): Promise<ServerMessage> {
    return this.waitFor((message) => message.t === t, timeoutMs);
  }

  async waitForFrames(count: number, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.frames.length < count) await this.tick(deadline - Date.now());
  }

  async settle(ms = 60): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private tick(remainingMs: number): Promise<void> {
    if (remainingMs <= 0) return Promise.reject(new Error('timed out waiting for message'));
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for message')), remainingMs);
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.socket.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      this.socket.once('close', () => resolve());
      this.socket.close();
    });
  }
}

export async function connect(port: number): Promise<Inbox> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  socket.binaryType = 'nodebuffer';
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  return new Inbox(socket);
}
