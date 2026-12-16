import { basename } from 'node:path';
import { nanoid } from 'nanoid';
import { PTY_DEFAULT_COLS, PTY_DEFAULT_ROWS } from '@augdeck/shared';
import type { Session } from '@augdeck/shared';
import { log } from '../log.js';
import type { CreateSessionInput, PtyLike, SessionRegistryLike } from '../seams.js';

/**
 * In-memory session table. F07 adds the C4 reducer next to it; F12 makes it write-through.
 */
export class SessionRegistry implements SessionRegistryLike {
  private readonly sessions = new Map<string, Session>();
  private focusedSid: string | null = null;
  private readonly upsertListeners: Array<(session: Session) => void> = [];
  private readonly removedListeners: Array<(sid: string) => void> = [];
  private pty: PtyLike | null = null;

  /** The PTY is reachable only through `PtyLike`; unbound, sessions exist without a process. */
  bindPty(pty: PtyLike): void {
    this.pty = pty;
  }

  list(): Session[] {
    return [...this.sessions.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  get(sid: string): Session | undefined {
    return this.sessions.get(sid);
  }

  create(input: CreateSessionInput): Session {
    const now = Date.now();
    const session: Session = {
      sid: `s_${nanoid(10)}`,
      name: input.name ?? basename(input.cwd) ?? 'session',
      cwd: input.cwd,
      state: input.asleep === true ? 'parked' : 'starting',
      needsYou: [],
      flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
      createdAt: now,
      lastEventAt: now,
      // Opening a tab is the operator's intent; an untouched one still ages from here.
      lastActiveAt: now,
      ...(input.asleep === true ? { parkedAt: now } : {}),
      // Imported tab: the conversation is the durable asset, so it is known before SessionStart
      // rebinds it. Lets a restart resume the same conversation even if the tab never started.
      ...(input.resume === undefined ? {} : { claudeSessionId: input.resume }),
      ...(input.gid === undefined ? {} : { gid: input.gid }),
    };
    this.upsert(session);
    if (input.asleep !== true) this.spawn(session, input.resume);
    return session;
  }

  upsert(session: Session): Session {
    this.sessions.set(session.sid, session);
    for (const listener of this.upsertListeners) listener(session);
    return session;
  }

  patch(sid: string, patch: Partial<Session>): Session | undefined {
    const current = this.sessions.get(sid);
    if (!current) return undefined;
    return this.upsert({ ...current, ...patch, sid: current.sid });
  }

  remove(sid: string): boolean {
    if (!this.sessions.delete(sid)) return false;
    if (this.focusedSid === sid) this.focusedSid = null;
    for (const listener of this.removedListeners) listener(sid);
    return true;
  }

  setFocus(sid: string | null): void {
    this.focusedSid = sid;
    if (sid === null) return;
    const session = this.sessions.get(sid);
    if (session?.flags.unread) {
      this.upsert({ ...session, flags: { ...session.flags, unread: false } });
    }
  }

  focused(): string | null {
    return this.focusedSid;
  }

  onUpsert(fn: (session: Session) => void): void {
    this.upsertListeners.push(fn);
  }

  onRemoved(fn: (sid: string) => void): void {
    this.removedListeners.push(fn);
  }

  private spawn(session: Session, resume?: string): void {
    if (!this.pty) return;
    try {
      this.pty.spawn({
        sid: session.sid,
        cwd: session.cwd,
        name: session.name,
        cols: PTY_DEFAULT_COLS,
        rows: PTY_DEFAULT_ROWS,
        ...(resume === undefined ? {} : { resume }),
      });
    } catch (err) {
      log.error({ err, sid: session.sid }, 'pty spawn failed');
    }
  }
}
