import { EVENT_RING_SIZE } from '@augdeck/shared';

interface RingEntry {
  seq: number;
  frame: string;
}

/** Encoded broadcast frames kept for reconnect replay (C1: `hello.client.lastSeq`). */
export class EventRing {
  private readonly entries: Array<RingEntry | undefined>;
  private start = 0;
  private count = 0;

  constructor(private readonly capacity: number = EVENT_RING_SIZE) {
    this.entries = new Array<RingEntry | undefined>(capacity);
  }

  push(seq: number, frame: string): void {
    const slot = (this.start + this.count) % this.capacity;
    this.entries[slot] = { seq, frame };
    if (this.count === this.capacity) this.start = (this.start + 1) % this.capacity;
    else this.count += 1;
  }

  /** Replay is only sound while the entry right after `lastSeq` has not been evicted. */
  covers(lastSeq: number): boolean {
    const oldest = this.entries[this.start];
    return this.count === 0 || (oldest !== undefined && oldest.seq <= lastSeq + 1);
  }

  since(lastSeq: number): string[] {
    const frames: string[] = [];
    for (let i = 0; i < this.count; i += 1) {
      const entry = this.entries[(this.start + i) % this.capacity];
      if (entry !== undefined && entry.seq > lastSeq) frames.push(entry.frame);
    }
    return frames;
  }

  size(): number {
    return this.count;
  }
}
