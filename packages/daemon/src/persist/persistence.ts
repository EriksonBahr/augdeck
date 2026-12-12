import { Buffer } from 'node:buffer';
import type { z } from 'zod';
import {
  clientDataSchemas,
  homePaths,
  WORKSPACE_LAYOUT_ID,
  type ClientData,
  type ClientMessageType,
  type Session,
} from '@augdeck/shared';
import { claudeSessionToResume } from '../conversations/bindings.js';
import { isDirectory } from '../conversations/resolve.js';
import { checkpoint, createRepos, openDatabase, type Db, type Repos } from '../db/index.js';
import type { BusClient, DaemonContext, Disposable } from '../seams.js';
import { rehydrate, type BootReport } from './boot.js';
import { archiveSession, readSnapshot, writeSnapshot } from './files.js';

/** C5 policy 3: a scrollback snapshot every 30s, and only when the screen actually moved. */
export const SNAPSHOT_INTERVAL_MS = 30_000;
/** A resume that dies inside this window never really started. */
export const RESUME_FAILURE_MS = 5_000;
export const SNAPSHOT_MIN_BYTES = 4 * 1024;

const KV_LAST_BOOT = 'daemon.lastBootAt';
const KV_SHUTDOWN = 'daemon.shutdown';

export interface PersistenceOptions {
  home?: string;
  now?: () => number;
  snapshotIntervalMs?: number;
  /** Snapshot every session and checkpoint the WAL on SIGTERM/SIGINT. */
  handleSignals?: boolean;
}

/**
 * Write-through persistence (C5 policy 1): every mutation the daemon publishes or accepts is in
 * SQLite before the call returns. Nothing here owns state — it observes the seams and mirrors.
 */
export class Persistence implements Disposable {
  readonly db: Db;
  readonly repos: Repos;
  private readonly now: () => number;
  private readonly snapshotIntervalMs: number;
  private readonly handleSignals: boolean;
  /** When each session last entered `starting`, so an instant exit is distinguishable. */
  private readonly resumedAt = new Map<string, number>();
  /** Sessions whose last start died at once; attach stops respawning them on its own. */
  private readonly resumeBlocked = new Set<string>();
  /** Bytes seen per session since its last snapshot. */
  private readonly dirty = new Map<string, number>();
  private readonly onSignal = (): void => this.shutdown();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private boot: BootReport | null = null;

  constructor(
    private readonly ctx: DaemonContext,
    readonly home: string,
    options: PersistenceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.snapshotIntervalMs = options.snapshotIntervalMs ?? SNAPSHOT_INTERVAL_MS;
    this.handleSignals = options.handleSignals ?? true;
    this.db = openDatabase(homePaths(home).db);
    this.repos = createRepos(this.db);
  }

  /** Rehydrates before subscribing, so restoring the registry cannot echo back into the db. */
  start(): BootReport {
    const at = this.now();
    const previous = this.repos.kv.get(KV_SHUTDOWN);
    if (previous === 'dirty') this.ctx.log.warn('previous shutdown was not graceful');
    this.repos.kv.set(KV_SHUTDOWN, 'dirty');
    this.repos.kv.set(KV_LAST_BOOT, String(at));

    const boot = rehydrate({ repos: this.repos, registry: this.ctx.registry, now: at });
    this.boot = boot;
    // Replayed before subscribing, so the panel table the MCP tools read is populated without
    // echoing every restored row straight back into the db.
    for (const panel of this.repos.panels.list()) this.ctx.bus.publish('panel.upsert', { panel });
    this.subscribe();

    this.ctx.log.info(
      { sessions: boot.sessions.length, orphaned: boot.orphaned, cleanShutdown: previous !== 'dirty' },
      'state rehydrated',
    );
    return boot;
  }

  report(): BootReport | null {
    return this.boot;
  }

  /** Snapshot everything alive, mark the shutdown clean and fold the WAL back in. */
  shutdown(): void {
    for (const session of this.ctx.registry.list()) this.snapshot(session.sid);
    try {
      this.repos.kv.set(KV_SHUTDOWN, 'clean');
    } catch (err) {
      this.ctx.log.warn({ err }, 'shutdown bookkeeping failed');
    }
    checkpoint(this.db);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.handleSignals) {
      process.removeListener('SIGTERM', this.onSignal);
      process.removeListener('SIGINT', this.onSignal);
    }
    this.shutdown();
    this.db.close();
  }

  private subscribe(): void {
    const { bus, registry, pty } = this.ctx;

    // Covers every session mutation: the C4 manager also writes back through the registry.
    registry.onUpsert((session) => {
      // Path-independent: a lazy resume and an imported conversation both land in `starting`.
      if (session.state === 'starting' && !this.resumedAt.has(session.sid)) {
        this.resumedAt.set(session.sid, this.now());
      }
      this.guard('session', () => this.saveSession(session));
    });
    registry.onRemoved((sid) => this.guard('session.removed', () => this.dropSession(sid)));
    pty.onExit((sid, code) => this.guard('resume.exit', () => this.onResumeExit(sid, code)));

    bus.observe('panel.upsert', ({ panel }) =>
      this.guard('panel.upsert', () => this.repos.panels.upsert(panel)),
    );
    bus.observe('panel.removed', ({ panelId, sid }) =>
      this.guard('panel.removed', () => this.repos.panels.remove(sid, panelId)),
    );
    bus.observe('panel.state', ({ sid, panelId, state }) =>
      this.guard('panel.state', () => this.repos.panels.setState(sid, panelId, state, this.now())),
    );

    // Asking for a resume by hand is the operator overriding the auto-retry block.
    this.onClient('session.resume', ({ sid }) => this.resumeBlocked.delete(sid));
    this.onClient('layout.save', ({ id, json }) => this.repos.layouts.save(id, json, this.now()));
    this.onClient('attach', (data, client) => this.onAttach(data, client));

    bus.snapshotProvider('panels', () => this.repos.panels.list());
    bus.snapshotProvider('layouts', () => {
      const workspace = this.repos.layouts.get(WORKSPACE_LAYOUT_ID);
      return workspace === undefined ? [] : [workspace];
    });

    pty.onData((sid, chunk) => this.dirty.set(sid, (this.dirty.get(sid) ?? 0) + chunk.byteLength));
    this.schedule();

    if (this.handleSignals) {
      process.on('SIGTERM', this.onSignal);
      process.on('SIGINT', this.onSignal);
    }
  }

  private saveSession(session: Session): void {
    this.repos.sessions.upsert(session, this.now());
    // The mirror outlives the child, so the last screen is still readable here.
    if (session.state === 'parked' || session.state === 'dead') this.snapshot(session.sid);
  }

  private dropSession(sid: string): void {
    this.repos.sessions.remove(sid);
    this.repos.panels.removeBySid(sid);
    this.dirty.delete(sid);
    archiveSession(this.home, sid);
  }

  /**
   * Lazy resume (F12): a restored tab has no process. The frozen scrollback goes out first so the
   * screen is readable before `claude` is asked to come back.
   */
  private onAttach(data: ClientData['attach'], client: BusClient): void {
    const { sid, cols, rows } = data;
    if (this.ctx.pty.has(sid)) return;
    const session = this.ctx.registry.get(sid);
    if (!session) return;
    const frozen = readSnapshot(this.home, sid) ?? '';
    const blocked = this.resumeBlocked.has(sid);
    // Only `session.restore` brings an archived session back; an attach from a stale viewer reads.
    const archived = session.archivedAt !== undefined;
    const gone = !isDirectory(session.cwd);
    const banner = archived
      ? '\r\n\u001b[2m— augdeck: this session is archived; restore it to resume —\u001b[0m\r\n'
      : gone
        ? '\r\n\u001b[31m— augdeck: this session\'s folder is gone; nothing was resumed —\u001b[0m\r\n'
        : blocked
          ? '\r\n\u001b[31m— augdeck: this session failed to start; use resume to try again —\u001b[0m\r\n'
          : session.claudeSessionId === undefined
            ? '\r\n\u001b[33m— augdeck: no earlier conversation to resume; starting a new one —\u001b[0m\r\n'
            : '\r\n\u001b[2m— augdeck: resuming this conversation —\u001b[0m\r\n';
    this.ctx.bus.sendTo(client, 'pty.snapshot', {
      sid,
      snapshotB64: Buffer.from(frozen + banner, 'utf8').toString('base64'),
    });
    if (blocked || archived || gone) return;
    this.resume(session, cols, rows);
  }

  private resume(session: Session, cols: number, rows: number): void {
    const resume = claudeSessionToResume(this.ctx.registry, session, { home: this.home });
    this.ctx.registry.patch(session.sid, {
      state: 'starting',
      needsYou: [],
      parkedAt: undefined,
      lastEventAt: this.now(),
    });
    try {
      this.ctx.pty.spawn({
        sid: session.sid,
        cwd: session.cwd,
        name: session.name,
        cols,
        rows,
        ...(resume === undefined ? {} : { resume }),
      });
    } catch (err) {
      this.ctx.log.error({ err, sid: session.sid }, 'lazy resume spawn failed');
      return;
    }
    this.ctx.log.info({ sid: session.sid, claudeSessionId: resume }, 'lazy resume on attach');
  }

  /**
   * A spawn that dies at once would be retried by the next attach, and the one after that:
   * a restart loop the operator sees as a blinking terminal. Stop auto-retrying — but never
   * discard `claudeSessionId`. The cause may be transient (a crash, a bad AUGDECK_CMD) and the
   * conversation is the one thing here that cannot be rebuilt. An explicit `session.resume`
   * clears the block and tries again.
   */
  private onResumeExit(sid: string, code: number): void {
    const startedAt = this.resumedAt.get(sid);
    this.resumedAt.delete(sid);
    if (startedAt === undefined || this.now() - startedAt > RESUME_FAILURE_MS) return;
    const session = this.ctx.registry.get(sid);
    if (session === undefined) return;
    // A park kills the process on purpose (F13 marks `parked` before killing). Counting our own
    // SIGTERM as a failed start would block the resume of exactly the session the operator asked
    // to put away, and greet them with "this session failed to start" on the way back.
    if (session.state === 'parked') return;
    this.resumeBlocked.add(sid);
    this.ctx.log.warn({ sid, code }, 'session died on startup; not auto-retrying');
  }

  private schedule(): void {
    const timer = setTimeout(() => {
      this.schedule();
      for (const [sid, bytes] of this.dirty) {
        if (bytes >= SNAPSHOT_MIN_BYTES) this.snapshot(sid);
      }
    }, this.snapshotIntervalMs);
    timer.unref();
    this.timer = timer;
  }

  private snapshot(sid: string): void {
    if (!this.ctx.pty.has(sid)) return;
    const text = this.ctx.pty.snapshot(sid);
    this.dirty.delete(sid);
    if (text.length === 0) return;
    writeSnapshot(this.home, sid, text);
  }

  private onClient<T extends ClientMessageType>(
    t: T,
    fn: (data: ClientData[T], client: BusClient) => void,
  ): void {
    const schema = clientDataSchemas[t] as unknown as z.ZodType<ClientData[T]>;
    this.ctx.bus.handle(t, (data, client) => {
      const parsed = schema.safeParse(data);
      if (!parsed.success) {
        this.ctx.log.warn({ t, issues: parsed.error.issues }, 'persistence discarded invalid message');
        return;
      }
      this.guard(t, () => fn(parsed.data, client));
    });
  }

  /** A persistence failure logs and stays out of the way; the daemon keeps serving. */
  private guard(what: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.ctx.log.error({ err, what }, 'persistence write failed');
    }
  }
}
