import { PTY_BACKPRESSURE_BYTES, PTY_COALESCE_MS, encodePtyFrame } from '@augdeck/shared';
import type { BusClient } from '../seams.js';

interface Stream {
  streamId: number;
  viewers: Set<BusClient>;
  gapped: Set<BusClient>;
  pending: Uint8Array[];
  pendingBytes: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface PtyBroadcasterDeps {
  snapshotB64(sid: string): string;
  onGap(client: BusClient, sid: string): void;
  onSnapshot(client: BusClient, sid: string, snapshotB64: string): void;
  coalesceMs?: number;
  /** Cap on unsent bytes per session; reaching it forces an early flush. */
  maxPendingBytes?: number;
  backpressureBytes?: number;
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * PTY fan-out (C1 §Regras de fluxo 1, 2 and 4): coalesces output per session, sends only to
 * attached viewers and drops — never buffers — for clients that stopped draining.
 */
export class PtyBroadcaster {
  private readonly streams = new Map<string, Stream>();
  private readonly coalesceMs: number;
  private readonly maxPendingBytes: number;
  private readonly backpressureBytes: number;
  private nextStreamId = 0;

  constructor(private readonly deps: PtyBroadcasterDeps) {
    this.coalesceMs = deps.coalesceMs ?? PTY_COALESCE_MS;
    this.maxPendingBytes = deps.maxPendingBytes ?? PTY_BACKPRESSURE_BYTES;
    this.backpressureBytes = deps.backpressureBytes ?? PTY_BACKPRESSURE_BYTES;
  }

  streamIdFor(sid: string): number {
    return this.stream(sid).streamId;
  }

  addViewer(sid: string, client: BusClient): void {
    this.stream(sid).viewers.add(client);
  }

  removeViewer(sid: string, client: BusClient): void {
    const stream = this.streams.get(sid);
    if (!stream) return;
    stream.viewers.delete(client);
    stream.gapped.delete(client);
    if (stream.viewers.size === 0) this.discardPending(stream);
  }

  removeClient(client: BusClient): void {
    for (const [sid] of this.streams) this.removeViewer(sid, client);
  }

  viewerCount(sid: string): number {
    return this.streams.get(sid)?.viewers.size ?? 0;
  }

  pendingBytes(): number {
    let total = 0;
    for (const stream of this.streams.values()) total += stream.pendingBytes;
    return total;
  }

  push(sid: string, chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    const stream = this.stream(sid);
    if (stream.viewers.size === 0) return;
    stream.pending.push(chunk);
    stream.pendingBytes += chunk.byteLength;
    if (stream.pendingBytes >= this.maxPendingBytes) {
      this.flush(sid);
      return;
    }
    this.schedule(sid, stream);
  }

  flush(sid: string): void {
    const stream = this.streams.get(sid);
    if (!stream) return;
    this.unschedule(stream);

    const payload = stream.pendingBytes > 0 ? concat(stream.pending, stream.pendingBytes) : null;
    stream.pending.length = 0;
    stream.pendingBytes = 0;
    const frame = payload === null ? null : encodePtyFrame(stream.streamId, payload);

    for (const client of stream.viewers) {
      if (client.bufferedAmount > this.backpressureBytes) {
        if (!stream.gapped.has(client)) {
          stream.gapped.add(client);
          this.deps.onGap(client, sid);
        }
        continue;
      }
      if (stream.gapped.delete(client)) {
        this.deps.onSnapshot(client, sid, this.deps.snapshotB64(sid));
        continue;
      }
      if (frame !== null) client.send(frame);
    }

    if (stream.gapped.size > 0) this.schedule(sid, stream);
  }

  flushAll(): void {
    for (const [sid] of this.streams) this.flush(sid);
  }

  dispose(sid: string): void {
    const stream = this.streams.get(sid);
    if (!stream) return;
    this.unschedule(stream);
    this.streams.delete(sid);
  }

  disposeAll(): void {
    for (const stream of this.streams.values()) this.unschedule(stream);
    this.streams.clear();
  }

  private stream(sid: string): Stream {
    const existing = this.streams.get(sid);
    if (existing) return existing;
    this.nextStreamId = (this.nextStreamId + 1) % 0x10000;
    const created: Stream = {
      streamId: this.nextStreamId,
      viewers: new Set(),
      gapped: new Set(),
      pending: [],
      pendingBytes: 0,
      timer: null,
    };
    this.streams.set(sid, created);
    return created;
  }

  private schedule(sid: string, stream: Stream): void {
    if (stream.timer !== null) return;
    const timer = setTimeout(() => {
      stream.timer = null;
      this.flush(sid);
    }, this.coalesceMs);
    timer.unref?.();
    stream.timer = timer;
  }

  private unschedule(stream: Stream): void {
    if (stream.timer === null) return;
    clearTimeout(stream.timer);
    stream.timer = null;
  }

  private discardPending(stream: Stream): void {
    this.unschedule(stream);
    stream.pending.length = 0;
    stream.pendingBytes = 0;
  }
}
