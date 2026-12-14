import type { DaemonContext } from '../seams.js';

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

/** Every control character but tab and newline: C0, DEL and C1. */
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** What may be pasted into a terminal: nothing in it can end the paste or send an escape. */
export function stripControl(text: string): string {
  return text.replace(CONTROL, '');
}

/**
 * Types one message into the session's composer and submits it (C1 "Review", "Canvas"); false,
 * and nothing written, when the session has no process to read it.
 */
export function submitToComposer(ctx: Pick<DaemonContext, 'registry' | 'pty'>, sid: string, message: string): boolean {
  // A parked session's process may take seconds to exit, and `has` outlives the process: a
  // write to either is lost.
  const state = ctx.registry.get(sid)?.state;
  if (state === undefined || state === 'parked' || state === 'dead' || ctx.pty.pid(sid) === undefined) return false;
  // One write: the paste markers keep the newlines in the composer, the CR submits the whole.
  ctx.pty.write(sid, `${PASTE_START}${stripControl(message)}${PASTE_END}\r`);
  return true;
}
