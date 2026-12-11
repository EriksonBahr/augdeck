import type { PtyLike } from '../seams.js';

export type Verdict = 'own' | 'foreign';

export interface SessionStartFacts {
  sid: string;
  /** `claudeSessionId` the tab holds now. */
  bound: string | undefined;
  incoming: string;
  source: string | undefined;
  claudePid: number | undefined;
}

interface Claim {
  /** PTY pid when the claim was made; a different one means the tab runs a new process. */
  ptyPid: number | undefined;
  claudePid: number | undefined;
}

/**
 * Which claude may move a tab's binding (C2 1.4.0). `AUGDECK_SESSION` reaches every descendant of
 * the tab's claude, so the session header alone never proves the sender is the tab's own process.
 *
 * - No PTY for the tab: nothing of ours is running, so the sender is somebody else.
 * - Sender pid equal to the PTY pid: the tab's own process, whatever the source.
 * - The first SessionStart accepted since the PTY started claims the tab; while that process
 *   lives, a SessionStart from another pid is foreign.
 * - `startup` against a bound tab is foreign: a process starts up once, and a tab only spawns
 *   fresh when it has nothing to resume.
 */
export class TabOwnership {
  private readonly claims = new Map<string, Claim>();

  constructor(private readonly pty: Pick<PtyLike, 'has' | 'pid'>) {}

  judge(facts: SessionStartFacts): Verdict {
    const { sid, bound, incoming, source, claudePid } = facts;
    if (!this.pty.has(sid)) return 'foreign';
    const ptyPid = this.pty.pid(sid);
    const claim = this.current(sid, ptyPid);

    if (claudePid !== undefined) {
      if (claudePid === ptyPid) {
        this.claims.set(sid, { ptyPid, claudePid });
        return 'own';
      }
      if (claim?.claudePid !== undefined) return claudePid === claim.claudePid ? 'own' : 'foreign';
    }
    if (source === 'startup' && bound !== undefined && incoming !== bound) return 'foreign';
    if (claim === undefined) this.claims.set(sid, { ptyPid, claudePid });
    return 'own';
  }

  /** Any other event: foreign only when the claim and the sender both name a pid, and differ. */
  isForeign(sid: string, claudePid: number | undefined): boolean {
    const claim = this.claims.get(sid);
    if (claim?.claudePid === undefined || claudePid === undefined) return false;
    if (claudePid === claim.claudePid) return false;
    return this.current(sid, this.pty.pid(sid)) !== undefined;
  }

  forget(sid: string): void {
    this.claims.delete(sid);
  }

  private current(sid: string, ptyPid: number | undefined): Claim | undefined {
    const claim = this.claims.get(sid);
    if (claim === undefined || claim.ptyPid === ptyPid) return claim;
    this.claims.delete(sid);
    return undefined;
  }
}
