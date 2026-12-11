import type { BusClient, PtyLike, PtySpec } from '../src/seams.js';

/** PtyLike double: the bus may only reach a terminal through this interface (F02 owns the real one). */
export class FakePty implements PtyLike {
  readonly spawned: PtySpec[] = [];
  readonly writes: Array<{ sid: string; data: string | Uint8Array }> = [];
  readonly resizes: Array<{ sid: string; cols: number; rows: number }> = [];
  readonly killed: string[] = [];

  private readonly alive = new Set<string>();
  private readonly pids = new Map<string, number>();
  private readonly snapshots = new Map<string, string>();
  private dataFn: ((sid: string, chunk: Uint8Array) => void) | null = null;
  private exitFn: ((sid: string, code: number) => void) | null = null;

  spawn(spec: PtySpec): void {
    this.spawned.push(spec);
    this.alive.add(spec.sid);
  }

  write(sid: string, data: string | Uint8Array): void {
    this.writes.push({ sid, data });
  }

  resize(sid: string, cols: number, rows: number): void {
    this.resizes.push({ sid, cols, rows });
  }

  kill(sid: string): void {
    this.killed.push(sid);
    this.alive.delete(sid);
  }

  dispose(sid: string): void {
    this.alive.delete(sid);
  }

  disposeAll(): void {
    this.alive.clear();
  }

  pid(sid: string): number | undefined {
    return this.pids.get(sid);
  }

  /** Models the OS pid of the tab's process; unset sids report none, as before. */
  setPid(sid: string, pid: number): void {
    this.pids.set(sid, pid);
  }

  has(sid: string): boolean {
    return this.alive.has(sid);
  }

  snapshot(sid: string): string {
    return this.snapshots.get(sid) ?? '';
  }

  onData(fn: (sid: string, chunk: Uint8Array) => void): void {
    this.dataFn = fn;
  }

  onExit(fn: (sid: string, code: number) => void): void {
    this.exitFn = fn;
  }

  setSnapshot(sid: string, text: string): void {
    this.snapshots.set(sid, text);
  }

  emit(sid: string, chunk: Uint8Array): void {
    this.dataFn?.(sid, chunk);
  }

  exit(sid: string, code = 0): void {
    this.exitFn?.(sid, code);
  }
}

/** BusClient double with a bufferedAmount the test controls. */
export class FakeClient implements BusClient {
  readonly texts: string[] = [];
  readonly frames: Uint8Array[] = [];
  bufferedAmount = 0;
  closed = false;

  constructor(readonly id: string) {}

  send(payload: string | Uint8Array): void {
    if (typeof payload === 'string') this.texts.push(payload);
    else this.frames.push(payload);
  }

  close(): void {
    this.closed = true;
  }

  receivedBytes(): number {
    return this.frames.reduce((total, frame) => total + frame.byteLength - 3, 0);
  }
}
