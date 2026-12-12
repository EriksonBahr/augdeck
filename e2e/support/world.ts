/** What a scenario remembers between its steps. One per scenario, never shared. */
export class World {
  /** Folder name in the feature file -> its path on disk. */
  readonly folders = new Map<string, string>();
  /** Session name -> when its last prompt was submitted. */
  readonly turns = new Map<string, number>();
  /** Panel id -> the tasks a task list was last asked to show. */
  readonly tasklists = new Map<string, Array<{ id: string; title: string; status: string }>>();
  /** Anything else a later step compares against. */
  readonly marks = new Map<string, unknown>();
  /** Project folders made from now on ask before every tool, whatever the operator's own mode. */
  askBeforeTools = false;

  folder(name: string): string {
    const path = this.folders.get(name);
    if (path === undefined) throw new Error(`no project folder "${name}" in this scenario`);
    return path;
  }

  turn(name: string): number {
    const since = this.turns.get(name);
    if (since === undefined) throw new Error(`"${name}" was never asked anything in this scenario`);
    return since;
  }

  mark<T>(key: string): T {
    if (!this.marks.has(key)) throw new Error(`nothing remembered as "${key}"`);
    return this.marks.get(key) as T;
  }
}
