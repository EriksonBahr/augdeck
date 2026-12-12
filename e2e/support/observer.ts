import { setTimeout as delay } from 'node:timers/promises';
import {
  encodeClientMessage,
  parseServerMessage,
  type FeedbackItem,
  type Group,
  type Panel,
  type ServerMessage,
  type Session,
} from '@augdeck/shared';

export interface Heard {
  at: number;
  message: ServerMessage;
}

/**
 * A second viewer on the daemon's bus, the way a second browser window is one. It only listens:
 * it never sends input, focus or anything that changes what it watches. Scenarios read state
 * from the page; this exists for what is too brief to be sure of seeing there (a turn that
 * starts and ends between two polls) and for what the page does not show (a `panel.action`).
 */
export class Observer {
  readonly sessions = new Map<string, Session>();
  readonly panels = new Map<string, Panel>();
  readonly groups = new Map<string, Group>();
  readonly feedback = new Map<string, FeedbackItem>();
  readonly heard: Heard[] = [];
  private socket: WebSocket | null = null;
  private closed = false;
  private helloCount = 0;

  constructor(private readonly url: string) {}

  /** A fresh viewer's first look: what a page opened now would receive. */
  static async hello(port: number): Promise<Extract<ServerMessage, { t: 'hello' }>['data']> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no hello within 10s')), 10_000);
        socket.onopen = () => socket.send(encodeClientMessage('hello.client', {}, Date.now()));
        socket.onerror = () => reject(new Error('the bus refused the connection'));
        socket.onmessage = (event: MessageEvent) => {
          if (typeof event.data !== 'string') return;
          const parsed = parseServerMessage(event.data);
          if (parsed.ok && parsed.value.t === 'hello') {
            clearTimeout(timer);
            resolve(parsed.value.data);
          }
        };
      });
    } finally {
      socket.close();
    }
  }

  static async connect(port: number): Promise<Observer> {
    const observer = new Observer(`ws://127.0.0.1:${port}/ws`);
    observer.open();
    await observer.until(() => observer.helloCount > 0, 15_000, 'the first hello');
    return observer;
  }

  get hellos(): number {
    return this.helloCount;
  }

  private open(): void {
    if (this.closed) return;
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => socket.send(encodeClientMessage('hello.client', {}, Date.now()));
    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return;
      const parsed = parseServerMessage(event.data);
      if (parsed.ok) this.take(parsed.value);
    };
    socket.onclose = () => {
      this.socket = null;
      if (!this.closed) setTimeout(() => this.open(), 250);
    };
    socket.onerror = () => undefined;
  }

  private take(message: ServerMessage): void {
    this.heard.push({ at: Date.now(), message });
    switch (message.t) {
      case 'hello':
        this.helloCount += 1;
        this.sessions.clear();
        this.panels.clear();
        this.groups.clear();
        this.feedback.clear();
        for (const session of message.data.sessions) this.sessions.set(session.sid, session);
        for (const panel of message.data.panels) this.panels.set(key(panel.sid, panel.panelId), panel);
        for (const group of message.data.groups) this.groups.set(group.gid, group);
        for (const item of message.data.feedback) this.feedback.set(item.id, item);
        return;
      case 'session.upsert':
        if (message.data.session.archivedAt === undefined) {
          this.sessions.set(message.data.session.sid, message.data.session);
        } else {
          this.sessions.delete(message.data.session.sid);
        }
        return;
      case 'session.removed':
        this.sessions.delete(message.data.sid);
        return;
      case 'panel.upsert':
        this.panels.set(key(message.data.panel.sid, message.data.panel.panelId), message.data.panel);
        return;
      case 'panel.state': {
        const panel = this.panels.get(key(message.data.sid, message.data.panelId));
        if (panel !== undefined) {
          const content = (panel.content ?? {}) as Record<string, unknown>;
          this.panels.set(key(panel.sid, panel.panelId), {
            ...panel,
            content: { ...content, state: message.data.state },
          });
        }
        return;
      }
      case 'panel.removed':
        this.panels.delete(key(message.data.sid, message.data.panelId));
        return;
      case 'group.upsert':
        this.groups.set(message.data.group.gid, message.data.group);
        return;
      case 'group.removed':
        this.groups.delete(message.data.gid);
        return;
      case 'feedback.upsert':
        this.feedback.set(message.data.item.id, message.data.item);
        return;
      case 'feedback.removed':
        this.feedback.delete(message.data.id);
        return;
      default:
        return;
    }
  }

  session(name: string): Session | undefined {
    return [...this.sessions.values()].find((s) => s.name === name);
  }

  panel(sid: string, panelId: string): Panel | undefined {
    return this.panels.get(key(sid, panelId));
  }

  /** Session states this viewer heard for `sid` after `since`, in order. */
  statesSince(sid: string, since: number): string[] {
    return this.heard
      .filter((h) => h.at >= since && h.message.t === 'session.upsert' && h.message.data.session.sid === sid)
      .map((h) => (h.message.t === 'session.upsert' ? h.message.data.session.state : ''));
  }

  actionsSince(since: number): Array<{ panelId: string; sid: string; action: string; payload: unknown }> {
    const out: Array<{ panelId: string; sid: string; action: string; payload: unknown }> = [];
    for (const h of this.heard) {
      if (h.at >= since && h.message.t === 'panel.action') out.push(h.message.data);
    }
    return out;
  }

  async until(probe: () => boolean, ms: number, what: string): Promise<void> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (probe()) return;
      await delay(50);
    }
    if (!probe()) throw new Error(`timed out after ${ms}ms waiting for ${what}`);
  }

  close(): void {
    this.closed = true;
    this.socket?.close();
    this.socket = null;
  }
}

function key(sid: string, panelId: string): string {
  return `${sid}/${panelId}`;
}
