import { hookResponse, ReminderPolicy } from './reminder.js';
import { attachTodoMirror } from './todos.js';
import type { Hono } from 'hono';
import { CLAUDE_PID_HEADER, SESSION_HEADER } from '@augdeck/shared';
import { recordBinding } from '../conversations/bindings.js';
import type { DaemonContext } from '../seams.js';
import {
  claudePidSchema,
  hookBodySchema,
  isKnownHookEvent,
  type HookBody,
  type HookEvent,
} from './events.js';
import { TabOwnership } from './ownership.js';

/** Bounded so a wedged consumer can never grow memory without limit; oldest is dropped. */
const MAX_QUEUE = 1000;
const MAX_EVENT_NAME = 64;

export interface RawHook {
  event: string;
  sid: string;
  raw: string;
  receivedAt: number;
  claudePid?: number;
}

export interface HookIngestOptions {
  /** AUGDECK_HOME the binding history is kept under. */
  home?: string;
}

export type HookEventListener = (event: HookEvent) => void;

/**
 * Computed from state already in memory, on the request path, before the event is queued (C2).
 * First non-null wins; the events a responder does not answer must return `null`.
 */
export type HookResponder = (event: string, sid: string, raw: string) => Record<string, unknown> | null;

export interface HookIngest {
  /**
   * F07 subscribes here to run the C4 reducer. Listeners run on the queue consumer, one
   * event at a time, in arrival order; a listener that throws is logged and skipped.
   */
  onHookEvent(fn: HookEventListener): void;
  /** Where a feature answers a hook instead of only observing it (C2 1.1.0). */
  onHookReply(fn: HookResponder): void;
  reply(event: string, sid: string, raw: string): Record<string, unknown>;
  enqueue(hook: RawHook): void;
  /** Resolves once the queue is empty. */
  drained(): Promise<void>;
  pending(): number;
}

class Ingest implements HookIngest {
  private readonly queue: RawHook[] = [];
  private readonly listeners: HookEventListener[] = [];
  private readonly responders: HookResponder[] = [];
  private readonly waiters: Array<() => void> = [];
  private readonly ownership: TabOwnership;
  private draining = false;

  constructor(
    private readonly ctx: DaemonContext,
    private readonly options: HookIngestOptions = {},
  ) {
    this.ownership = new TabOwnership(ctx.pty);
    ctx.registry.onRemoved((sid) => this.ownership.forget(sid));
  }

  onHookEvent(fn: HookEventListener): void {
    this.listeners.push(fn);
  }

  onHookReply(fn: HookResponder): void {
    this.responders.push(fn);
  }

  reply(event: string, sid: string, raw: string): Record<string, unknown> {
    for (const responder of this.responders) {
      try {
        const answer = responder(event, sid, raw);
        if (answer !== null) return answer;
      } catch (err) {
        // A broken responder must never cost the session anything (C2 principle).
        this.ctx.log.error({ err, event, sid }, 'hook responder failed');
      }
    }
    return {};
  }

  enqueue(hook: RawHook): void {
    if (this.queue.length >= MAX_QUEUE) {
      const dropped = this.queue.shift();
      this.ctx.log.warn(
        { event: dropped?.event, sid: dropped?.sid },
        'hook queue full, dropping oldest',
      );
    }
    this.queue.push(hook);
    if (this.draining) return;
    this.draining = true;
    setImmediate(() => this.drain());
  }

  pending(): number {
    return this.queue.length;
  }

  drained(): Promise<void> {
    if (!this.draining && this.queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private drain(): void {
    for (;;) {
      const hook = this.queue.shift();
      if (!hook) break;
      try {
        this.consume(hook);
      } catch (err) {
        this.ctx.log.error({ err, event: hook.event, sid: hook.sid }, 'hook consumer failed');
      }
    }
    this.draining = false;
    for (const waiter of this.waiters.splice(0)) waiter();
  }

  private consume(hook: RawHook): void {
    const { event, sid, receivedAt, claudePid } = hook;
    const parsed = parseBody(hook.raw);
    if (!parsed.ok) {
      this.ctx.log.warn({ event, sid, reason: parsed.error }, 'discarding invalid hook payload');
      return;
    }
    if (!this.ctx.registry.get(sid)) {
      this.ctx.log.warn({ event, sid }, 'discarding hook for unknown session');
      return;
    }

    // A child claude's SessionEnd would otherwise mark a live tab dead.
    if (event !== 'SessionStart' && this.ownership.isForeign(sid, claudePid)) {
      this.ctx.log.debug({ event, sid, claudePid }, 'ignored hook from another claude process');
      return;
    }

    const known = isKnownHookEvent(event);
    const hookEvent: HookEvent = {
      sid,
      event,
      known,
      body: parsed.value,
      receivedAt,
      ...(claudePid === undefined ? {} : { claudePid }),
    };
    const latencyMs = Date.now() - receivedAt;

    if (known) {
      if (!this.bind(hookEvent)) return;
      this.ctx.log.debug(
        { event, sid, claudeSessionId: parsed.value.session_id, latencyMs },
        'hook ingested',
      );
    } else {
      this.ctx.log.info({ event, sid, latencyMs }, 'unknown hook event accepted');
    }

    for (const listener of this.listeners) {
      try {
        listener(hookEvent);
      } catch (err) {
        this.ctx.log.error({ err, event, sid }, 'hook listener failed');
      }
    }
  }

  /**
   * Only the tab's own claude moves `claude_session_id` (C2 1.4.0). A SessionStart from any other
   * process is dropped whole: false keeps it from the C4 reducer too.
   */
  private bind(event: HookEvent): boolean {
    if (event.event !== 'SessionStart') return true;
    const incoming = event.body.session_id;
    const session = this.ctx.registry.get(event.sid);
    if (!incoming || !session) return true;
    const { sid, claudePid } = event;
    const source = event.body.source;
    const bound = session.claudeSessionId;

    if (this.ownership.judge({ sid, bound, incoming, source, claudePid }) === 'foreign') {
      this.ctx.log.info(
        { sid, claudeSessionId: incoming, bound, source, claudePid },
        'ignored SessionStart from another claude process',
      );
      return false;
    }
    if (bound === incoming) return true;
    this.ctx.registry.patch(sid, { claudeSessionId: incoming });
    recordBinding(sid, bound, incoming, event.receivedAt, this.options);
    this.ctx.log.info({ sid, claudeSessionId: incoming, source, claudePid }, 'bound claude session');
    return true;
  }
}

type ParsedBody = { ok: true; value: HookBody } | { ok: false; error: string };

function parseBody(raw: string): ParsedBody {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid json' };
  }
  const result = hookBodySchema.safeParse(json);
  if (result.success) return { ok: true, value: result.data };
  const error = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  return { ok: false, error };
}

export function createHookIngest(ctx: DaemonContext, options: HookIngestOptions = {}): HookIngest {
  return new Ingest(ctx, options);
}

function claudePidFrom(header: string | undefined): number | undefined {
  const parsed = claudePidSchema.safeParse(header?.trim());
  return parsed.success ? parsed.data : undefined;
}

/**
 * C2 ingest: answers `200 {}` without touching the payload and queues the work. Returns the
 * ingest so F07 can attach its reducer with `onHookEvent`.
 */
export function registerHookRoutes(
  app: Hono,
  ctx: DaemonContext,
  ingest = createHookIngest(ctx),
): HookIngest {
  const reminder = new ReminderPolicy(ctx);
  ingest.onHookReply((event, sid) => {
    const context = reminder.contextFor(event, sid);
    return context === null ? null : hookResponse(event, context);
  });
  ingest.onHookEvent(attachTodoMirror(ctx));
  app.post('/hooks/:event', async (c) => {
    const receivedAt = Date.now();
    const event = c.req.param('event').slice(0, MAX_EVENT_NAME);
    const sid = c.req.header(SESSION_HEADER) ?? 'unknown';
    const claudePid = claudePidFrom(c.req.header(CLAUDE_PID_HEADER));
    let raw: string;
    try {
      raw = await c.req.text();
    } catch {
      raw = '';
    }
    ingest.enqueue({ event, sid, raw, receivedAt, ...(claudePid === undefined ? {} : { claudePid }) });
    // Still fire-and-forget: the reply is computed from state already in memory, never from
    // processing this event (C2 rule 1 — the queue is drained on a later tick).
    return c.json(ingest.reply(event, sid, raw));
  });
  return ingest;
}
