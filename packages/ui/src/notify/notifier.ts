import type { AugDeckState } from '../state';
import { createBadge } from './badge';
import {
  NOTIFY_WINDOW_MS,
  badgeState,
  buildSnapshot,
  diffEvents,
  type NotifyEvent,
  type Snapshot,
} from './model';
import { createPermissionGate } from './permission';
import { isSoundEnabled, playAlert } from './sound';

export interface NotifierOptions {
  /** Notification click: focus the window, then this session's tab. */
  onActivate: (sid: string) => void;
  doc?: Document;
  now?: () => number;
}

export type NotifierState = Pick<AugDeckState, 'sessions'>;

export interface Notifier {
  sync: (state: NotifierState) => void;
  dispose: () => void;
}

export function createNotifier(options: NotifierOptions): Notifier {
  const doc = options.doc ?? document;
  const now = options.now ?? Date.now;
  const badge = createBadge(doc);
  const gate = createPermissionGate();
  /** sid → instant its notification window closes. */
  const windows = new Map<string, number>();
  let previous: Snapshot | null = null;

  /** The whole point of F14: never duplicate what the operator is already looking at. */
  const offscreen = (): boolean => doc.hidden || !doc.hasFocus();

  function emit(event: NotifyEvent): void {
    const api = (globalThis as { Notification?: typeof Notification }).Notification;
    if (api === undefined || !offscreen()) return;
    let notification: Notification;
    try {
      notification = new api(event.title, { body: event.body, tag: `augdeck:${event.sid}` });
    } catch {
      return;
    }
    notification.onclick = () => {
      (globalThis as { focus?: () => void }).focus?.();
      options.onActivate(event.sid);
      notification.close();
    };
    if (event.kind === 'needs_you' && isSoundEnabled()) playAlert();
  }

  function show(event: NotifyEvent): void {
    const decision = event.kind === 'needs_you' ? gate.ensure() : gate.granted();
    if (typeof decision === 'boolean') {
      if (decision) emit(event);
      return;
    }
    void decision.then((allowed) => {
      if (allowed) emit(event);
    });
  }

  /**
   * The OS notification is the alert, not the scoreboard: what a suppressed event would have
   * said is already on the favicon, the title and the taskbar.
   */
  function handle(event: NotifyEvent): void {
    if (!offscreen()) return;
    const at = now();
    if (at < (windows.get(event.sid) ?? 0)) return;
    windows.set(event.sid, at + NOTIFY_WINDOW_MS);
    show(event);
  }

  return {
    sync: (state) => {
      const next = buildSnapshot(state.sessions);
      const events = diffEvents(previous, next);
      previous = next;
      badge.apply(badgeState(next));
      for (const event of events) handle(event);
    },

    dispose: () => {
      windows.clear();
      badge.clear();
    },
  };
}
