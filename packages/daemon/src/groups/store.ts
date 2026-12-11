import { nanoid } from 'nanoid';
import type { Group } from '@augdeck/shared';
import type { GroupRepo } from '../db/groups.js';

/** C4 rule 4: the display name keeps its shape, the identity key is trimmed and case-folded. */
export function groupNameKey(name: string): string {
  return name.trim().toLowerCase();
}

export type RenameResult =
  | { ok: true; group: Group }
  | { ok: false; code: 'unknown_group' | 'group_exists' };

/**
 * The group table, in memory and mirrored to C5. Names are unique by `groupNameKey`, which is what
 * makes creation by typed name idempotent instead of ambiguous.
 */
export class GroupStore {
  private readonly groups = new Map<string, Group>();

  constructor(private readonly repo: GroupRepo | null) {
    for (const group of repo?.list() ?? []) this.groups.set(group.gid, group);
  }

  list(): Group[] {
    return [...this.groups.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  get(gid: string): Group | undefined {
    return this.groups.get(gid);
  }

  byName(name: string): Group | undefined {
    const key = groupNameKey(name);
    return this.list().find((group) => groupNameKey(group.name) === key);
  }

  /** Idempotent by name (C1): an existing name answers with the group that already carries it. */
  create(name: string, now: number): Group {
    const existing = this.byName(name);
    if (existing) return existing;
    const group: Group = { gid: `g_${nanoid(10)}`, name: name.trim(), createdAt: now };
    this.groups.set(group.gid, group);
    this.repo?.upsert(group);
    return group;
  }

  rename(gid: string, name: string): RenameResult {
    const current = this.groups.get(gid);
    if (!current) return { ok: false, code: 'unknown_group' };
    const clash = this.byName(name);
    if (clash && clash.gid !== gid) return { ok: false, code: 'group_exists' };
    const group: Group = { ...current, name: name.trim() };
    this.groups.set(gid, group);
    this.repo?.upsert(group);
    return { ok: true, group };
  }

  remove(gid: string): boolean {
    if (!this.groups.delete(gid)) return false;
    this.repo?.remove(gid);
    return true;
  }
}
