import { describe, expect, it } from 'vitest';
import { EVENT_RING_SIZE } from '@augdeck/shared';
import { EventRing } from '../src/bus/ring.js';

describe('event ring', () => {
  it('replays only what the client missed', () => {
    const ring = new EventRing(8);
    for (let seq = 1; seq <= 5; seq += 1) ring.push(seq, `frame-${seq}`);

    expect(ring.since(3)).toEqual(['frame-4', 'frame-5']);
    expect(ring.since(5)).toEqual([]);
    expect(ring.since(0)).toHaveLength(5);
    expect(ring.covers(0)).toBe(true);
  });

  it('reports the gap it can no longer cover', () => {
    const ring = new EventRing(4);
    for (let seq = 1; seq <= 10; seq += 1) ring.push(seq, `frame-${seq}`);

    expect(ring.size()).toBe(4);
    expect(ring.covers(6)).toBe(true);
    expect(ring.covers(7)).toBe(true);
    expect(ring.covers(5)).toBe(false);
    expect(ring.since(7)).toEqual(['frame-8', 'frame-9', 'frame-10']);
  });

  it('covers anything while empty and defaults to the C1 size', () => {
    expect(new EventRing().covers(0)).toBe(true);
    const ring = new EventRing();
    for (let seq = 1; seq <= EVENT_RING_SIZE + 10; seq += 1) ring.push(seq, `frame-${seq}`);
    expect(ring.size()).toBe(EVENT_RING_SIZE);
    expect(ring.covers(10)).toBe(true);
    expect(ring.covers(9)).toBe(false);
  });
});
