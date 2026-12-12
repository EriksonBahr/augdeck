import { clientDataSchemas, type ClientData, type Session } from '@augdeck/shared';
import { claudeSessionToResume } from '../conversations/bindings.js';
import { isDirectory } from '../conversations/resolve.js';
import type { HookIngest } from '../hooks/index.js';
import type { BusClient, DaemonContext } from '../seams.js';
import { reduce, type StateEvent } from './reducer.js';

/**
 * C4 emission budget: a transition broadcasts at once, activity-only churn coalesces into one
 * `session.upsert` per second per session (F07 acceptance 4).
 */
export const ACTIVITY_THROTTLE_MS = 1000;

type ActionType = 'session.park' | 'session.resume' | 'session.kill';

export type SessionChangeListener = (session: Session) => void;

/**
 * Owns `Session.state`: feeds every C2 hook, PTY exit and C1 action through the reducer and
 * writes the result back to the registry, which is what broadcasts `session.upsert`.
 */
export class SessionStateManager {
  /** Reduced sessions waiting out the activity throttle; also the reducer input while pending. */
  private readonly pending = new Map<string, Session>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly lastEmitAt = new Map<string, number>();
  private readonly emitted = new Map<string, Session>();
  private readonly listeners: SessionChangeListener[] = [];

  constructor(private readonly ctx: DaemonContext) {}

  attach(ingest: HookIngest): void {
    ingest.onHookEvent((event) =>
      this.apply(event.sid, {
        kind: 'hook',
        name: event.event,
        body: event.body,
        at: event.receivedAt,
        focused: this.ctx.registry.focused() === event.sid,
      }),
    );
    this.ctx.pty.onExit((sid) => this.apply(sid, { kind: 'exit', at: Date.now() }));
    this.ctx.registry.onRemoved((sid) => this.forget(sid));
    // Renames, focus and the claude session binding write straight to the registry; a pending
    // activity update must not be flushed on top of them.
    this.ctx.registry.onUpsert((session) => {
      if (this.emitted.get(session.sid) !== session) this.pending.delete(session.sid);
    });
    this.handleAction('session.park', (sid) => this.park(sid));
    this.handleAction('session.resume', (sid, client) => this.resume(sid, client));
    this.handleAction('session.kill', (sid) => this.kill(sid));
  }

  /** Hook point for F12: persistence subscribes here instead of to the bus. */
  onSessionChanged(fn: SessionChangeListener): void {
    this.listeners.push(fn);
  }

  close(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
  }

  private park(sid: string): void {
    const session = this.ctx.registry.get(sid);
    if (!session || session.state === 'parked' || session.state === 'dead') return;
    // State first: the exit that follows is deliberate and must not read as death (C4).
    this.apply(sid, { kind: 'action', action: 'park', at: Date.now() });
    this.ctx.pty.kill(sid);
    this.ctx.pty.dispose(sid);
    this.ctx.log.info({ sid }, 'session parked');
  }

  private resume(sid: string, client: BusClient): void {
    const session = this.ctx.registry.get(sid);
    if (!session || (session.state !== 'parked' && session.state !== 'dead')) return;
    if (!isDirectory(session.cwd)) {
      this.ctx.bus.sendTo(client, 'error', { code: 'cwd_missing', msg: `folder is gone: ${session.cwd}` });
      return;
    }
    this.apply(sid, { kind: 'action', action: 'resume', at: Date.now() });
    // A dead session keeps its pty entry so the last screen survives; spawn refuses a duplicate.
    this.ctx.pty.dispose(sid);
    const resume = claudeSessionToResume(this.ctx.registry, session);
    if (resume === undefined) {
      this.ctx.log.warn({ sid }, 'resuming without a claude session id: starting a new conversation');
    }
    try {
      this.ctx.pty.spawn({
        sid,
        cwd: session.cwd,
        name: session.name,
        ...(resume === undefined ? {} : { resume }),
      });
    } catch (err) {
      this.ctx.log.error({ err, sid }, 'resume spawn failed');
    }
  }

  private kill(sid: string): void {
    const session = this.ctx.registry.get(sid);
    if (!session) return;
    this.ctx.pty.kill(sid);
    this.apply(sid, { kind: 'action', action: 'kill', at: Date.now() });
  }

  private handleAction(t: ActionType, fn: (sid: string, client: BusClient) => void): void {
    this.ctx.bus.handle(t, (data, client) => {
      const parsed = clientDataSchemas[t].safeParse(data);
      if (!parsed.success) {
        this.ctx.log.warn({ t, issues: parsed.error.issues }, 'discarding invalid session action');
        return;
      }
      fn((parsed.data as ClientData[ActionType]).sid, client);
    });
  }

  private apply(sid: string, event: StateEvent): void {
    const current = this.pending.get(sid) ?? this.ctx.registry.get(sid);
    if (!current) return;
    const next = reduce(current, event);
    if (next === current) return;
    if (transitioned(current, next)) {
      this.flush(sid, next);
      return;
    }
    const wait = (this.lastEmitAt.get(sid) ?? 0) + ACTIVITY_THROTTLE_MS - Date.now();
    if (wait <= 0) {
      this.flush(sid, next);
      return;
    }
    this.pending.set(sid, next);
    if (this.timers.has(sid)) return;
    const timer = setTimeout(() => {
      this.timers.delete(sid);
      const pending = this.pending.get(sid);
      if (pending) this.flush(sid, pending);
    }, wait);
    timer.unref();
    this.timers.set(sid, timer);
  }

  /** The reducer owns state, needsYou, flags, activity and the timestamps; nothing else. */
  private flush(sid: string, session: Session): void {
    this.pending.delete(sid);
    const timer = this.timers.get(sid);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(sid);
    }
    const base = this.ctx.registry.get(sid);
    if (!base) return;
    const merged: Session = {
      ...base,
      state: session.state,
      needsYou: session.needsYou,
      flags: session.flags,
      activity: session.activity,
      lastEventAt: session.lastEventAt,
      lastActiveAt: session.lastActiveAt,
      parkedAt: session.parkedAt,
    };
    this.lastEmitAt.set(sid, Date.now());
    this.emitted.set(sid, merged);
    this.ctx.registry.upsert(merged);
    for (const listener of this.listeners) {
      try {
        listener(merged);
      } catch (err) {
        this.ctx.log.error({ err, sid }, 'session change listener failed');
      }
    }
  }

  private forget(sid: string): void {
    const timer = this.timers.get(sid);
    if (timer) clearTimeout(timer);
    this.timers.delete(sid);
    this.pending.delete(sid);
    this.lastEmitAt.delete(sid);
    this.emitted.delete(sid);
  }
}

/** Everything but activity and `lastEventAt`: these must broadcast without waiting. */
function transitioned(a: Session, b: Session): boolean {
  return (
    a.state !== b.state ||
    a.parkedAt !== b.parkedAt ||
    a.flags.unread !== b.flags.unread ||
    a.flags.compacting !== b.flags.compacting ||
    a.flags.bgTasks !== b.flags.bgTasks ||
    a.flags.keepHot !== b.flags.keepHot ||
    a.needsYou.length !== b.needsYou.length ||
    a.needsYou.some((source, i) => source !== b.needsYou[i])
  );
}
