import { Buffer } from 'node:buffer';
import type {
  ClientData,
  ClientMessageType,
  ServerData,
  ServerMessageType,
} from '@augdeck/shared';
import { listRecentCwds } from '../conversations/recent.js';
import { isDirectory, resolveConversationCwd } from '../conversations/resolve.js';
import { log } from '../log.js';
import type { BusClient, GroupResolver, PtyLike, SessionRegistryLike } from '../seams.js';
import type { PtyBroadcaster } from './pty-stream.js';

export interface RuntimeContext {
  pty(): PtyLike | null;
  registry(): SessionRegistryLike | null;
  streams: PtyBroadcaster;
  groups(): GroupResolver | null;
  sendTo<T extends ServerMessageType>(client: BusClient, t: T, data: ServerData[T]): void;
}

export interface HandlerHost {
  handle(
    t: ClientMessageType,
    fn: (data: unknown, client: BusClient) => void | Promise<void>,
  ): void;
}

/** The dispatcher already validated `data` against the C1 schema selected by `t`. */
function on<T extends ClientMessageType>(
  host: HandlerHost,
  t: T,
  fn: (data: ClientData[T], client: BusClient) => void,
): void {
  host.handle(t, (data, client) => fn(data as ClientData[T], client));
}

/**
 * C1 handlers that need the PTY and the session registry. Features that own richer behaviour
 * (F07 state machine, F13 parking) re-register their own via `bus.handle`.
 */
export function registerRuntimeHandlers(host: HandlerHost, ctx: RuntimeContext): void {
  const known = (sid: string): boolean => {
    const registry = ctx.registry();
    if (registry?.get(sid) !== undefined) return true;
    return ctx.pty()?.has(sid) === true;
  };

  const unknownSession = (client: BusClient, sid: string): void => {
    ctx.sendTo(client, 'error', { code: 'unknown_session', msg: `unknown session ${sid}` });
  };

  on(host, 'attach', ({ sid, cols, rows }, client) => {
    if (!known(sid)) {
      unknownSession(client, sid);
      return;
    }
    const pty = ctx.pty();
    ctx.streams.flush(sid);
    pty?.resize(sid, cols, rows);
    const snapshotB64 = Buffer.from(pty?.snapshot(sid) ?? '', 'utf8').toString('base64');
    ctx.sendTo(client, 'attach.ok', {
      sid,
      streamId: ctx.streams.streamIdFor(sid),
      snapshotB64,
      cols,
      rows,
    });
    ctx.streams.addViewer(sid, client);
  });

  on(host, 'detach', ({ sid }, client) => {
    ctx.streams.removeViewer(sid, client);
  });

  on(host, 'pty.input', ({ sid, dataB64 }) => {
    ctx.pty()?.write(sid, Buffer.from(dataB64, 'base64'));
  });

  on(host, 'pty.resize', ({ sid, cols, rows }) => {
    ctx.pty()?.resize(sid, cols, rows);
  });

  on(host, 'session.create', ({ cwd, name, resume, asleep, gid, groupName }, client) => {
    const registry = ctx.registry();
    if (!registry) {
      ctx.sendTo(client, 'error', { code: 'no_registry', msg: 'session registry unavailable' });
      return;
    }
    // A conversation already belongs to a directory; asking again is how you get it wrong.
    const resolved = cwd ?? (resume === undefined ? null : resolveConversationCwd(resume));
    if (resolved === null) {
      ctx.sendTo(client, 'error', {
        code: 'cwd_unknown',
        msg: 'this machine has no record of that conversation; give a cwd',
      });
      return;
    }
    if (!isDirectory(resolved)) {
      ctx.sendTo(client, 'error', { code: 'bad_cwd', msg: `not an existing directory: ${resolved}` });
      return;
    }
    // Resolved before the session exists (F29): a group applied afterwards would need the
    // handler to guess which session this very message produced.
    const group = ctx.groups()?.({
      ...(gid === undefined ? {} : { gid }),
      ...(groupName === undefined ? {} : { groupName }),
    }) ?? { ok: true as const };
    if (!group.ok) {
      ctx.sendTo(client, 'error', { code: group.code, msg: group.msg });
      return;
    }
    const session = registry.create({
      cwd: resolved,
      ...(name === undefined ? {} : { name }),
      ...(resume === undefined ? {} : { resume }),
      ...(asleep === undefined ? {} : { asleep }),
      ...(group.gid === undefined ? {} : { gid: group.gid }),
    });
    log.info({ sid: session.sid, cwd: resolved, resumed: resume ?? null }, 'session created');
  });

  on(host, 'session.lookup', ({ resume, reqId }, client) => {
    ctx.sendTo(client, 'session.lookup.ok', { reqId, cwd: resolveConversationCwd(resume) });
  });

  on(host, 'cwd.recent', ({ reqId, limit }, client) => {
    ctx.sendTo(client, 'cwd.recent.ok', {
      reqId,
      items: listRecentCwds(limit === undefined ? {} : { limit }),
    });
  });

  on(host, 'session.rename', ({ sid, name }, client) => {
    const registry = ctx.registry();
    if (registry?.patch(sid, { name }) === undefined) unknownSession(client, sid);
  });

  on(host, 'session.focus', ({ sid }) => {
    ctx.registry()?.setFocus(sid);
  });

  on(host, 'session.close', ({ sid }, client) => {
    const registry = ctx.registry();
    const pty = ctx.pty();
    if (pty?.has(sid) === true) {
      pty.kill(sid);
      pty.dispose(sid);
    }
    ctx.streams.dispose(sid);
    if (registry?.remove(sid) !== true) unknownSession(client, sid);
  });
}
