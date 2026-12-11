import { describe, expect, it, vi } from 'vitest';
import {
  endPty,
  isWindows,
  parseEtime,
  parsePs,
  POWERSHELL,
  treeStats,
  WIN_PS_SCRIPT,
  type PsRow,
  type PtyProcess,
} from '../src/platform/index.js';

const KB = 1024;

/**
 * `ps -Ao pid=,ppid=,rss=,etime=` with a three-level tree under 1000 (an stdio MCP server and
 * its own child), one unrelated root, and a sibling that must not be counted.
 */
const PS_TREE = [
  '    1     0  18896 05-14:31:09',
  '  900     1  20480    01:02:03',
  ' 1000   900 524288       10:00',
  ' 1001  1000 262144       09:59',
  ' 1002  1001 131072       09:58',
  ' 1003   900  65536       05:00',
].join('\n');

describe('windows', () => {
  it('never runs a profile: its banner would read as process table output', () => {
    expect(POWERSHELL.command).toBe('powershell.exe');
    expect(POWERSHELL.args).toContain('-NoProfile');
  });

  it('knows the platform it is on', () => {
    expect(isWindows('win32')).toBe(true);
    expect(isWindows('darwin')).toBe(false);
  });
});

describe('process table parsing across platforms', () => {
  const unix = ['  1  0  4096 01:00:30', '  42  1  2048 10:00', 'garbage'].join('\n');
  const windows = ['1,0,4096,3630', '42,1,2048,600', 'not,a,row'].join('\n');

  it('reads the unix columns', () => {
    expect(parsePs(unix)).toEqual([
      { pid: 1, ppid: 0, rssBytes: 4096 * 1024, uptimeS: 3630 },
      { pid: 42, ppid: 1, rssBytes: 2048 * 1024, uptimeS: 600 },
    ]);
  });

  it('reads the windows csv into the very same rows', () => {
    expect(parsePs(windows)).toEqual(parsePs(unix));
  });

  it('drops an unreadable row instead of poisoning the sample', () => {
    expect(parsePs('1,0,4096,nope\n2,1,1024,10')).toEqual([
      { pid: 2, ppid: 1, rssBytes: 1024 * 1024, uptimeS: 10 },
    ]);
  });

  it('walks the same tree whichever platform produced the table', () => {
    expect(treeStats(parsePs(windows), 1)).toEqual(treeStats(parsePs(unix), 1));
    expect(treeStats(parsePs(windows), 1)).toMatchObject({ procCount: 2 });
  });
});

/** The parked-RAM figure (F13) is a sum over this walk, so its edges have to hold. */
describe('process tree walk', () => {
  it('reads every etime shape and rejects the rest', () => {
    expect(parseEtime('09:58')).toBe(598);
    expect(parseEtime('01:02:03')).toBe(3723);
    expect(parseEtime('05-14:31:09')).toBe(5 * 86_400 + 52_269);
    expect(parseEtime('12')).toBeNull();
    expect(parseEtime('a:b')).toBeNull();
    expect(parseEtime('1:2:3:4')).toBeNull();
  });

  it('sums the whole subtree including grandchildren, and no sibling', () => {
    expect(treeStats(parsePs(PS_TREE), 1000)).toEqual({
      rssBytes: (524_288 + 262_144 + 131_072) * KB,
      procCount: 3,
      uptimeS: 600,
    });
  });

  it('counts a leaf alone and reports a vanished root as null', () => {
    const rows = parsePs(PS_TREE);
    expect(treeStats(rows, 1003)).toEqual({ rssBytes: 65_536 * KB, procCount: 1, uptimeS: 300 });
    expect(treeStats(rows, 4242)).toBeNull();
  });

  it('survives a ppid cycle left by pid reuse', () => {
    const rows: PsRow[] = [
      { pid: 10, ppid: 11, rssBytes: KB, uptimeS: 1 },
      { pid: 11, ppid: 10, rssBytes: KB, uptimeS: 2 },
    ];
    expect(treeStats(rows, 10)).toEqual({ rssBytes: 2 * KB, procCount: 2, uptimeS: 1 });
  });
});

describe('WIN_PS_SCRIPT', () => {
  it('asks for the four facts the parser needs, in KiB like ps', () => {
    expect(WIN_PS_SCRIPT).toContain('Win32_Process');
    expect(WIN_PS_SCRIPT).toContain('ProcessId');
    expect(WIN_PS_SCRIPT).toContain('ParentProcessId');
    expect(WIN_PS_SCRIPT).toContain('WorkingSetSize/1KB');
    expect(WIN_PS_SCRIPT).toContain('TotalSeconds');
  });
});

/** node-pty's Windows terminal: any signal name throws, a bare kill closes the console. */
class WindowsPty implements PtyProcess {
  constructor(
    readonly pid: number,
    private readonly trail: string[],
  ) {}

  kill(signal?: string): void {
    if (signal !== undefined) throw new Error('Signals not supported on windows.');
    this.trail.push('console closed');
  }
}

class UnixPty implements PtyProcess {
  readonly signals: Array<string | undefined> = [];
  constructor(readonly pid: number) {}

  kill(signal?: string): void {
    this.signals.push(signal);
  }
}

describe('endPty', () => {
  it('never hands node-pty a signal name on windows, whichever end was asked for', async () => {
    for (const signal of ['SIGTERM', 'SIGKILL', 'SIGHUP'] as const) {
      const trail: string[] = [];
      const tree = async (pid: number): Promise<boolean> => {
        trail.push(`tree ${pid}`);
        return true;
      };
      await expect(endPty(new WindowsPty(4242, trail), signal, 'win32', tree)).resolves.toBeUndefined();
      expect(trail).toEqual(['tree 4242', 'console closed']);
    }
  });

  it('kills the tree while its root still has a pid, and closes the console after', async () => {
    const trail: string[] = [];
    let release: () => void = () => undefined;
    const tree = (pid: number): Promise<boolean> =>
      new Promise((resolve) => {
        trail.push(`tree ${pid}`);
        release = () => resolve(true);
      });
    const ending = endPty(new WindowsPty(7, trail), 'SIGTERM', 'win32', tree);
    expect(trail).toEqual(['tree 7']);
    release();
    await ending;
    expect(trail).toEqual(['tree 7', 'console closed']);
  });

  it('still closes the console when the tree kill found nothing to kill', async () => {
    const trail: string[] = [];
    await endPty(new WindowsPty(7, trail), 'SIGKILL', 'win32', async () => false);
    expect(trail).toEqual(['console closed']);
  });

  it('delivers the signal itself on unix and never shells out', async () => {
    const pty = new UnixPty(9);
    const tree = vi.fn(async () => true);
    for (const signal of ['SIGTERM', 'SIGKILL', 'SIGHUP'] as const) {
      await endPty(pty, signal, 'darwin', tree);
      await endPty(pty, signal, 'linux', tree);
    }
    expect(pty.signals).toEqual(['SIGTERM', 'SIGTERM', 'SIGKILL', 'SIGKILL', 'SIGHUP', 'SIGHUP']);
    expect(tree).not.toHaveBeenCalled();
  });

  it('turns a failing kill into a rejection the caller can log', async () => {
    const broken: PtyProcess = {
      pid: 1,
      kill: () => {
        throw new Error('gone');
      },
    };
    await expect(endPty(broken, 'SIGTERM', 'darwin')).rejects.toThrow('gone');
  });
});
