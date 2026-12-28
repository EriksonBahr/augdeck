import type { Server as HttpServer } from 'node:http';
import type { Logger } from 'pino';
import type { ClientMessageType, ServerData, ServerMessageType, Session } from '@augdeck/shared';

/**
 * Interfaces shared by features that are built in parallel. Owned by the orchestrator:
 * a feature that needs a different shape must stop and report instead of changing this file.
 *
 * `server.ts` reaches every implementation through three fixed entry points, so a feature can
 * rewrite its own directory without touching a shared file:
 *   pty/index.ts    -> createPtyManager(): PtyLike
 *   state/index.ts  -> createSessionRegistry(): SessionRegistryLike
 *   bus/index.ts    -> createBus({ version }): AttachableBus
 */

export interface PtySpec {
  sid: string;
  cwd: string;
  name?: string;
  /** claude session id; when set the process is spawned with `--resume <id>`. */
  resume?: string;
  cols?: number;
  rows?: number;
}

export interface PtyLike {
  spawn(spec: PtySpec): void;
  write(sid: string, data: string | Uint8Array): void;
  resize(sid: string, cols: number, rows: number): void;
  kill(sid: string, signal?: NodeJS.Signals): void;
  dispose(sid: string): void;
  disposeAll(): void;
  has(sid: string): boolean;
  /** OS pid of the session's process, for anything that walks the process tree. */
  pid(sid: string): number | undefined;
  /** addon-serialize output of the headless mirror; '' when the sid is unknown. */
  snapshot(sid: string): string;
  onData(fn: (sid: string, chunk: Uint8Array) => void): void;
  onExit(fn: (sid: string, code: number) => void): void;
}

export interface BusClient {
  readonly id: string;
  readonly bufferedAmount: number;
  send(payload: string | Uint8Array): void;
  close(): void;
}

export type ClientMessageHandler = (data: unknown, client: BusClient) => void | Promise<void>;

export type SnapshotKey = 'sessions' | 'panels' | 'layouts' | 'groups' | 'feedback' | 'glossaries';

export interface BusLike {
  publish<T extends ServerMessageType>(t: T, data: ServerData[T]): void;
  sendTo<T extends ServerMessageType>(client: BusClient, t: T, data: ServerData[T]): void;
  /**
   * Fan-out: every handler registered for `t` runs, in registration order, and a throwing
   * handler never stops the others. Several features legitimately observe the same message
   * (`session.park` reaches parking and the state manager), so registering must never displace
   * an existing handler. Ownership decides which single handler answers the client; the rest
   * only observe.
   */
  handle(t: ClientMessageType, fn: ClientMessageHandler): void;
  /**
   * Observe what the daemon publishes. `publish` is the single choke point, so this is how a
   * feature reacts to another feature's broadcast without either importing the other —
   * persistence mirrors `panel.upsert` from the MCP panel store this way.
   */
  observe<T extends ServerMessageType>(t: T, fn: (data: ServerData[T]) => void): void;
  snapshotProvider(key: SnapshotKey, fn: () => unknown[]): void;
  /** `hello.keybindings` (C6) is a single object, so it cannot ride the array providers. */
  keybindingsProvider(fn: () => Record<string, unknown> | null): void;
  groupResolver(fn: GroupResolver): void;
  broadcastPty(sid: string, chunk: Uint8Array): void;
  clientCount(): number;
  close(): Promise<void>;
}

/** What `bus/index.ts` must export as `createBus({ version, identity })`. */
export interface AttachableBus extends BusLike {
  attach(server: HttpServer): void;
}

export interface CreateSessionInput {
  cwd: string;
  name?: string;
  /** Existing Claude Code session id: the tab continues that conversation (`--resume`). */
  resume?: string;
  /** C4 3.2.0: born `parked`, without a process. */
  asleep?: boolean;
  /** F29: the session is born inside this group, in the same upsert that creates it. */
  gid?: string;
}

/**
 * F29: resolves the group fields of a C1 `session.create` before the session exists, so the
 * feature that owns groups never has to guess which session a message produced.
 */
export type GroupResolver = (input: { gid?: string; groupName?: string }) =>
  | { ok: true; gid?: string }
  | { ok: false; code: string; msg: string };

export interface SessionRegistryLike {
  list(): Session[];
  get(sid: string): Session | undefined;
  create(input: CreateSessionInput): Session;
  upsert(session: Session): Session;
  patch(sid: string, patch: Partial<Session>): Session | undefined;
  remove(sid: string): boolean;
  setFocus(sid: string | null): void;
  focused(): string | null;
  onUpsert(fn: (session: Session) => void): void;
  onRemoved(fn: (sid: string) => void): void;
}

/** Registrars that own long-lived resources return this so `server.ts` can tear them down. */
export interface Disposable {
  close(): Promise<void> | void;
}

export interface DaemonContext {
  log: Logger;
  bus: BusLike;
  pty: PtyLike;
  registry: SessionRegistryLike;
  version: string;
}
