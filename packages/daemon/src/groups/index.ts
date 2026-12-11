import {
  augdeckHome,
  homePaths,
  type ClientData,
  type ClientMessageType,
} from '@augdeck/shared';
import { GroupRepo, openDatabase, type Db } from '../db/index.js';
import type { BusClient, DaemonContext } from '../seams.js';
import { GroupStore } from './store.js';

export { groupNameKey, GroupStore } from './store.js';
export type { RenameResult } from './store.js';

export interface GroupsHandle {
  close(): void;
}

export interface GroupsOptions {
  home?: string;
  now?: () => number;
}

/**
 * Seam for F29: `server.ts` reaches session groups only through here. Owns the `groups` snapshot
 * provider and the C1 `group.*` / `session.group` handlers, on its own C5 connection because it
 * is attached before persistence opens one.
 */
export function attachGroups(ctx: DaemonContext, options: GroupsOptions = {}): GroupsHandle {
  const now = options.now ?? Date.now;
  const home = options.home ?? augdeckHome();
  let db: Db | null = null;
  let repo: GroupRepo | null = null;
  try {
    db = openDatabase(homePaths(home).db);
    repo = new GroupRepo(db);
  } catch (err) {
    // Groups still work for this process; only surviving a restart is lost.
    ctx.log.error({ err, home }, 'group persistence disabled');
  }
  const store = new GroupStore(repo);

  ctx.bus.snapshotProvider('groups', () => store.list());

  const on = <T extends ClientMessageType>(
    t: T,
    fn: (data: ClientData[T], client: BusClient) => void,
  ): void => {
    // The dispatcher already validated `data` against the C1 schema selected by `t`.
    ctx.bus.handle(t, (data, client) => fn(data as ClientData[T], client));
  };

  const fail = (client: BusClient, code: string, msg: string): void => {
    ctx.bus.sendTo(client, 'error', { code, msg });
  };

  on('group.create', ({ name }) => {
    ctx.bus.publish('group.upsert', { group: store.create(name, now()) });
  });

  on('group.rename', ({ gid, name }, client) => {
    const result = store.rename(gid, name);
    if (result.ok) {
      ctx.bus.publish('group.upsert', { group: result.group });
      return;
    }
    fail(
      client,
      result.code,
      result.code === 'group_exists'
        ? `another group is already called ${name.trim()}`
        : `unknown group ${gid}`,
    );
  });

  // Removing a folder never removes a session (C4 rule 3): the members come back loose.
  on('group.remove', ({ gid }) => {
    const members = ctx.registry.list().filter((session) => session.gid === gid);
    if (!store.remove(gid)) return;
    ctx.bus.publish('group.removed', { gid });
    for (const member of members) ctx.registry.patch(member.sid, { gid: undefined });
  });

  on('session.group', ({ sid, gid }, client) => {
    if (ctx.registry.get(sid) === undefined) {
      fail(client, 'unknown_session', `unknown session ${sid}`);
      return;
    }
    // A gid the daemon never sent would be a dangling pointer the viewer reads as loose (C4
    // rule 2); refusing it keeps the two ways of being loose from meaning different things.
    if (gid !== null && store.get(gid) === undefined) {
      fail(client, 'unknown_group', `unknown group ${gid}`);
      return;
    }
    ctx.registry.patch(sid, { gid: gid ?? undefined });
  });

  // `gid` wins over `groupName` (C1); a typed name goes through the same idempotent create, so
  // the session is born inside in a single upsert, without the UI sequencing two round trips.
  ctx.bus.groupResolver(({ gid, groupName }) => {
    if (gid !== undefined) {
      if (store.get(gid) === undefined) {
        return { ok: false, code: 'unknown_group', msg: `unknown group ${gid}` };
      }
      return { ok: true, gid };
    }
    if (groupName === undefined) return { ok: true };
    const group = store.create(groupName, now());
    ctx.bus.publish('group.upsert', { group });
    return { ok: true, gid: group.gid };
  });

  return {
    close: () => {
      db?.close();
      db = null;
    },
  };
}
