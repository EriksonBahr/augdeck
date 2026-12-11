import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PTY_BACKPRESSURE_BYTES, PTY_COALESCE_MS, decodePtyFrame } from '@augdeck/shared';
import { PtyBroadcaster } from '../src/bus/pty-stream.js';
import { FakeClient } from './fakes.js';
import type { BusClient } from '../src/seams.js';

const SID = 's_stream';

interface Trace {
  gaps: string[];
  snapshots: string[];
}

function makeBroadcaster(snapshot = 'SNAP'): { streams: PtyBroadcaster; trace: Trace } {
  const trace: Trace = { gaps: [], snapshots: [] };
  const streams = new PtyBroadcaster({
    snapshotB64: () => Buffer.from(snapshot, 'utf8').toString('base64'),
    onGap: (client: BusClient, sid: string) => trace.gaps.push(`${client.id}:${sid}`),
    onSnapshot: (client: BusClient, sid: string) => trace.snapshots.push(`${client.id}:${sid}`),
  });
  return { streams, trace };
}

function chunk(size: number, fill: number): Uint8Array {
  return new Uint8Array(size).fill(fill);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('pty coalescing', () => {
  it('merges everything written inside one 16ms window into a single frame', () => {
    vi.useFakeTimers();
    const { streams } = makeBroadcaster();
    const viewer = new FakeClient('a');
    streams.addViewer(SID, viewer);

    streams.push(SID, Buffer.from('one '));
    streams.push(SID, Buffer.from('two '));
    streams.push(SID, Buffer.from('three'));
    expect(viewer.frames).toHaveLength(0);

    vi.advanceTimersByTime(PTY_COALESCE_MS);

    expect(viewer.frames).toHaveLength(1);
    const decoded = decodePtyFrame(viewer.frames[0] as Uint8Array);
    expect(decoded?.streamId).toBe(streams.streamIdFor(SID));
    expect(Buffer.from(decoded?.payload ?? new Uint8Array()).toString()).toBe('one two three');
  });

  it('drops output for sessions nobody is viewing', () => {
    vi.useFakeTimers();
    const { streams } = makeBroadcaster();
    streams.push(SID, chunk(1024, 7));
    expect(streams.pendingBytes()).toBe(0);

    const viewer = new FakeClient('a');
    streams.addViewer(SID, viewer);
    streams.push(SID, chunk(1024, 7));
    vi.advanceTimersByTime(PTY_COALESCE_MS);
    expect(viewer.frames).toHaveLength(1);

    streams.removeViewer(SID, viewer);
    streams.push(SID, chunk(1024, 7));
    vi.advanceTimersByTime(PTY_COALESCE_MS);
    expect(viewer.frames).toHaveLength(1);
  });
});

describe('pty backpressure', () => {
  it('streams 10MB coalesced to a healthy client and gaps the stalled one', () => {
    vi.useFakeTimers();
    const { streams, trace } = makeBroadcaster();
    const fast = new FakeClient('fast');
    const stalled = new FakeClient('stalled');
    stalled.bufferedAmount = PTY_BACKPRESSURE_BYTES + 1;
    streams.addViewer(SID, fast);
    streams.addViewer(SID, stalled);

    const block = chunk(4 * 1024, 65);
    const chunks = (10 * 1024 * 1024) / block.byteLength;
    for (let i = 0; i < chunks; i += 1) streams.push(SID, block);
    vi.advanceTimersByTime(PTY_COALESCE_MS);

    expect(fast.receivedBytes()).toBe(10 * 1024 * 1024);
    expect(fast.frames.length).toBeLessThan(chunks / 100);
    expect(stalled.frames).toHaveLength(0);
    expect(trace.gaps).toEqual(['stalled:s_stream']);
    expect(streams.pendingBytes()).toBe(0);

    stalled.bufferedAmount = 0;
    vi.advanceTimersByTime(PTY_COALESCE_MS);
    expect(trace.snapshots).toEqual(['stalled:s_stream']);
    expect(stalled.frames).toHaveLength(0);

    streams.push(SID, block);
    vi.advanceTimersByTime(PTY_COALESCE_MS);
    expect(stalled.receivedBytes()).toBe(block.byteLength);
    expect(trace.gaps).toHaveLength(1);
  });

  it('sends the recovery snapshot even when the pty went quiet', () => {
    vi.useFakeTimers();
    const { streams, trace } = makeBroadcaster();
    const stalled = new FakeClient('stalled');
    stalled.bufferedAmount = PTY_BACKPRESSURE_BYTES + 1;
    streams.addViewer(SID, stalled);

    streams.push(SID, chunk(1024, 1));
    vi.advanceTimersByTime(PTY_COALESCE_MS);
    expect(trace.gaps).toHaveLength(1);
    expect(trace.snapshots).toHaveLength(0);

    stalled.bufferedAmount = 0;
    vi.advanceTimersByTime(PTY_COALESCE_MS * 4);
    expect(trace.snapshots).toHaveLength(1);
  });

  it('keeps the heap flat while a stalled client eats 30MB', () => {
    const { streams } = makeBroadcaster();
    const stalled = new FakeClient('stalled');
    stalled.bufferedAmount = PTY_BACKPRESSURE_BYTES + 1;
    streams.addViewer(SID, stalled);

    const gc = (globalThis as { gc?: () => void }).gc;
    const blockBytes = 64 * 1024;
    gc?.();
    const before = process.memoryUsage().heapUsed;
    let peakPending = 0;
    for (let i = 0; i < (30 * 1024 * 1024) / blockBytes; i += 1) {
      streams.push(SID, chunk(blockBytes, i & 0xff));
      peakPending = Math.max(peakPending, streams.pendingBytes());
    }
    streams.flushAll();
    gc?.();
    const growth = process.memoryUsage().heapUsed - before;

    expect(peakPending).toBeLessThanOrEqual(PTY_BACKPRESSURE_BYTES);
    expect(stalled.frames).toHaveLength(0);
    expect(growth).toBeLessThan(16 * 1024 * 1024);
    streams.disposeAll();
  });
});
