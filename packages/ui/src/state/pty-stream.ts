import type { ServerData } from '@augdeck/shared';

export type PtyEvent =
  | ({ kind: 'attached' } & ServerData['attach.ok'])
  | { kind: 'data'; sid: string; payload: Uint8Array }
  | ({ kind: 'gap' } & ServerData['pty.gap'])
  | ({ kind: 'snapshot' } & ServerData['pty.snapshot']);

export type PtyListener = (event: PtyEvent) => void;

/**
 * Terminal-bound traffic bypasses the store: it is a byte stream, not view state. Terminals
 * subscribe per sid; binary frames are routed by the streamId `attach.ok` assigned.
 */
export class PtyStreamHub {
  private readonly listeners = new Map<string, Set<PtyListener>>();
  private readonly sidByStream = new Map<number, string>();

  subscribe(sid: string, fn: PtyListener): () => void {
    const existing = this.listeners.get(sid) ?? new Set<PtyListener>();
    existing.add(fn);
    this.listeners.set(sid, existing);
    return () => {
      const set = this.listeners.get(sid);
      if (!set) return;
      set.delete(fn);
      if (set.size === 0) this.listeners.delete(sid);
    };
  }

  bindStream(streamId: number, sid: string): void {
    this.sidByStream.set(streamId, sid);
  }

  sidForStream(streamId: number): string | undefined {
    return this.sidByStream.get(streamId);
  }

  emit(event: PtyEvent): void {
    const set = this.listeners.get(event.sid);
    if (!set) return;
    for (const fn of set) fn(event);
  }

  emitFrame(streamId: number, payload: Uint8Array): void {
    const sid = this.sidByStream.get(streamId);
    if (sid === undefined) return;
    this.emit({ kind: 'data', sid, payload });
  }

  clearStreams(): void {
    this.sidByStream.clear();
  }
}

export const ptyStreams = new PtyStreamHub();
