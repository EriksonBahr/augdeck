import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  encodeServerMessage,
  parseClientMessage,
  ROUTES,
  SERVER_COMMANDS,
  serverDataSchemas,
  type ClientData,
  type ClientMessageType,
  type ServerData,
  type ServerMessageType,
} from '@augdeck/shared';
import { log } from '../log.js';
import { isLoopbackRequest } from '../loopback.js';
import { bindRegistryPty, currentSessionRegistry } from '../state/index.js';
import type {
  AttachableBus,
  BusClient,
  ClientMessageHandler,
  PtyLike,
  SessionRegistryLike,
  SnapshotKey,
  GroupResolver,
} from '../seams.js';
import { SocketClient } from './client.js';
import { registerRuntimeHandlers } from './handlers.js';
import { PtyBroadcaster } from './pty-stream.js';
import { EventRing } from './ring.js';

/** How long shutdown waits for the client messages already dispatched to finish. */
export const DRAIN_MS = 2_000;
/** How long a client gets to answer the close before its socket is cut. */
export const CLOSE_HANDSHAKE_MS = 1_000;

/** A bus built without identity still has to emit a C1-valid hello. */
const FALLBACK_IDENTITY: DaemonIdentity = { daemonId: 'unknown', hostName: 'unknown' };

export interface DaemonIdentity {
  daemonId: string;
  hostName: string;
}

export interface BusOptions {
  version: string;
  /** C1 1.13.0; absent only in tests that never federate. */
  identity?: DaemonIdentity;
  pty?: PtyLike;
  registry?: SessionRegistryLike;
}

export interface RuntimeBinding {
  pty?: PtyLike;
  registry?: SessionRegistryLike;
}

/**
 * C1 transport: one seq-ordered event stream per daemon, fanned out to every client, plus the
 * binary PTY multiplex. Message semantics live in handlers registered through `handle`.
 */
export class Bus implements AttachableBus {
  private seq = 0;
  private readonly clients = new Map<string, SocketClient>();
  private readonly handlers = new Map<ClientMessageType, ClientMessageHandler[]>();
  private readonly providers = new Map<SnapshotKey, () => unknown[]>();
  private readonly observers = new Map<ServerMessageType, Array<(data: unknown) => void>>();
  private keybindings: (() => Record<string, unknown> | null) | null = null;
  private groups: GroupResolver | null = null;
  private readonly ring = new EventRing();
  private readonly streams: PtyBroadcaster;
  private pty: PtyLike | null;
  private registryOverride: SessionRegistryLike | null;
  private ptySubscribed = false;
  private wss: WebSocketServer | null = null;
  private closing: Promise<void> | null = null;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(private readonly options: BusOptions) {
    this.pty = options.pty ?? null;
    this.registryOverride = options.registry ?? null;
    this.streams = new PtyBroadcaster({
      snapshotB64: (sid) => Buffer.from(this.pty?.snapshot(sid) ?? '', 'utf8').toString('base64'),
      onGap: (client, sid) => this.sendTo(client, 'pty.gap', { sid }),
      onSnapshot: (client, sid, snapshotB64) =>
        this.sendTo(client, 'pty.snapshot', { sid, snapshotB64 }),
    });

    this.handle('hello.client', (data, client) =>
      this.onHelloClient(data as ClientData['hello.client'], client),
    );
    this.handle('ping', (_data, client) => this.sendTo(client, 'pong', {}));
    registerRuntimeHandlers(this, {
      pty: () => this.pty,
      registry: () => this.registry(),
      streams: this.streams,
      groups: () => this.groups,
      sendTo: (client, t, data) => this.sendTo(client, t, data),
    });

    if (this.pty) this.bindRuntime({ pty: this.pty });
  }

  /** Late wiring for the PTY manager and the registry `server.ts` owns. */
  bindRuntime(binding: RuntimeBinding): void {
    if (binding.registry) this.registryOverride = binding.registry;
    if (binding.pty) {
      this.pty = binding.pty;
      // Viewers belong to the session, not to one process: a resumed process streams to them.
      if (!this.ptySubscribed) {
        this.ptySubscribed = true;
        binding.pty.onData((sid, chunk) => this.forwardPty(sid, chunk));
      }
    }
    const registry = this.registry();
    if (registry && this.pty) bindRegistryPty(registry, this.pty);
  }

  attach(server: HttpServer): void {
    const wss = new WebSocketServer({ noServer: true });
    this.wss = wss;

    server.on('upgrade', (req, socket, head) => {
      const { origin, host } = req.headers;
      if (!isLoopbackRequest({ origin, host })) {
        log.warn({ origin, host, path: req.url }, 'refused non-loopback ws upgrade');
        socket.once('finish', () => socket.destroy());
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (path !== ROUTES.ws) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });

    wss.on('connection', (socket) => this.onConnection(socket));
  }

  /** Fan-out: every handler registered for `t` runs, in registration order. */
  handle(t: ClientMessageType, fn: ClientMessageHandler): void {
    const existing = this.handlers.get(t);
    if (existing) existing.push(fn);
    else this.handlers.set(t, [fn]);
  }

  snapshotProvider(key: SnapshotKey, fn: () => unknown[]): void {
    this.providers.set(key, fn);
  }

  keybindingsProvider(fn: () => Record<string, unknown> | null): void {
    this.keybindings = fn;
  }

  groupResolver(fn: GroupResolver): void {
    this.groups = fn;
  }

  observe<T extends ServerMessageType>(t: T, fn: (data: ServerData[T]) => void): void {
    const existing = this.observers.get(t);
    if (existing) existing.push(fn as (data: unknown) => void);
    else this.observers.set(t, [fn as (data: unknown) => void]);
  }

  publish<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
    this.seq += 1;
    const frame = encodeServerMessage(t, data, this.seq, Date.now());
    if (!SERVER_COMMANDS.has(t)) this.ring.push(this.seq, frame);
    for (const client of this.clients.values()) client.send(frame);
    for (const observer of this.observers.get(t) ?? []) {
      try {
        observer(data);
      } catch (err) {
        log.error({ err, t }, 'publish observer failed');
      }
    }
  }

  sendTo<T extends ServerMessageType>(client: BusClient, t: T, data: ServerData[T]): void {
    this.seq += 1;
    client.send(encodeServerMessage(t, data, this.seq, Date.now()));
  }

  broadcastPty(sid: string, chunk: Uint8Array): void {
    this.streams.push(sid, chunk);
  }

  streamIdFor(sid: string): number {
    return this.streams.streamIdFor(sid);
  }

  clientCount(): number {
    return this.clients.size;
  }

  currentSeq(): number {
    return this.seq;
  }

  close(): Promise<void> {
    this.closing ??= this.shutdown();
    return this.closing;
  }

  /** From the first line nothing new is accepted; what was already dispatched is waited for. */
  private async shutdown(): Promise<void> {
    const wss = this.wss;
    const closed =
      wss === null ? Promise.resolve() : new Promise<void>((resolve) => wss.close(() => resolve()));
    if (!(await within(Promise.allSettled(this.inFlight), DRAIN_MS))) {
      log.warn({ pending: this.inFlight.size }, 'shutdown left client messages unfinished');
    }
    this.streams.disposeAll();
    for (const client of this.clients.values()) client.close();
    if (!(await within(closed, CLOSE_HANDSHAKE_MS))) {
      for (const client of this.clients.values()) client.terminate();
      await closed;
    }
    this.clients.clear();
    this.wss = null;
  }

  private readKeybindings(): Record<string, unknown> | null {
    try {
      return this.keybindings?.() ?? null;
    } catch (err) {
      log.error({ err }, 'keybindings provider failed');
      return null;
    }
  }

  private registry(): SessionRegistryLike | null {
    return this.registryOverride ?? currentSessionRegistry();
  }

  /** F13: a parked session's viewers keep its frozen screen, which the exit text would wipe. */
  private forwardPty(sid: string, chunk: Uint8Array): void {
    if (this.registry()?.get(sid)?.state === 'parked') return;
    this.broadcastPty(sid, chunk);
  }

  private onConnection(socket: WebSocket): void {
    const client = new SocketClient(randomUUID(), socket);
    this.clients.set(client.id, client);
    log.debug({ clientId: client.id, clients: this.clients.size }, 'ws client connected');

    socket.on('message', (raw, isBinary) => {
      if (isBinary || this.closing !== null) return;
      const handled = this.dispatch(String(raw), client).finally(() => this.inFlight.delete(handled));
      this.inFlight.add(handled);
    });
    socket.on('close', () => {
      this.clients.delete(client.id);
      this.streams.removeClient(client);
      log.debug({ clientId: client.id, clients: this.clients.size }, 'ws client disconnected');
    });
    socket.on('error', (err) => log.warn({ err, clientId: client.id }, 'ws client error'));
  }

  private async dispatch(raw: string, client: BusClient): Promise<void> {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      log.warn({ error: parsed.error }, 'discarding invalid client message');
      this.sendTo(client, 'error', { code: 'bad_message', msg: parsed.error });
      return;
    }
    const handlers = this.handlers.get(parsed.value.t);
    if (!handlers?.length) {
      log.debug({ t: parsed.value.t }, 'no handler registered');
      return;
    }
    for (const handler of [...handlers]) {
      try {
        await handler(parsed.value.data, client);
      } catch (err) {
        log.error({ err, t: parsed.value.t }, 'client message handler failed');
        this.sendTo(client, 'error', {
          code: 'handler_failed',
          msg: `handler for ${parsed.value.t} failed`,
        });
      }
    }
  }

  private onHelloClient(data: ClientData['hello.client'], client: BusClient): void {
    const lastSeq = data.lastSeq ?? 0;
    if (lastSeq > 0 && lastSeq <= this.seq && this.ring.covers(lastSeq)) {
      for (const frame of this.ring.since(lastSeq)) client.send(frame);
      return;
    }
    this.sendHello(client);
  }

  private sendHello(client: BusClient): void {
    const identity = this.options.identity ?? FALLBACK_IDENTITY;
    const payload = {
      serverVersion: this.options.version,
      daemonId: identity.daemonId,
      hostName: identity.hostName,
      seq: this.seq,
      sessions: this.snapshot('sessions'),
      groups: this.snapshot('groups'),
      panels: this.snapshot('panels'),
      layouts: this.snapshot('layouts'),
      keybindings: this.readKeybindings(),
      feedback: this.snapshot('feedback'),
      glossaries: this.snapshot('glossaries'),
    };
    const result = serverDataSchemas.hello.safeParse(payload);
    if (!result.success) {
      log.error({ issues: result.error.issues }, 'snapshot providers produced an invalid hello');
      this.sendTo(client, 'hello', {
        serverVersion: this.options.version,
        daemonId: identity.daemonId,
        hostName: identity.hostName,
        seq: this.seq,
        sessions: [],
        groups: [],
        panels: [],
        layouts: [],
        keybindings: null,
        feedback: [],
        glossaries: [],
      });
      return;
    }
    this.sendTo(client, 'hello', result.data);
  }

  private snapshot(key: SnapshotKey): unknown[] {
    const provider = this.providers.get(key);
    if (!provider) return [];
    try {
      return provider();
    } catch (err) {
      log.error({ err, key }, 'snapshot provider failed');
      return [];
    }
  }
}

export function createBus(options: BusOptions): Bus {
  return new Bus(options);
}

function within(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  return Promise.race([promise.then(() => true), late]).finally(() => clearTimeout(timer));
}
