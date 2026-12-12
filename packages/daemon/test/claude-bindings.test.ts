import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { augdeckHome, homePaths } from '@augdeck/shared';
import {
  BINDINGS_FILE,
  BINDINGS_LIMIT,
  bindingHistory,
  recordBinding,
  resumeTarget,
} from '../src/conversations/bindings.js';
import { createHookIngest } from '../src/hooks/index.js';
import { log } from '../src/log.js';
import { Persistence } from '../src/persist/index.js';
import { SessionStateManager } from '../src/state/index.js';
import type { DaemonContext } from '../src/seams.js';
import { connect, startBus, TEST_VERSION, type Harness } from './harness.js';

const scratch = mkdtempSync(join(tmpdir(), 'augdeck-bindings-'));
let counter = 0;

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A Claude config dir whose projects tree holds a transcript for each id given. */
function claudeConfig(...withTranscript: string[]): { configDir: string; projectsDir: string } {
  counter += 1;
  const configDir = join(scratch, `claude-${counter}`);
  const projectDir = join(configDir, 'projects', '-repo');
  mkdirSync(projectDir, { recursive: true });
  for (const id of withTranscript) writeFileSync(join(projectDir, `${id}.jsonl`), '{}\n');
  return { configDir, projectsDir: join(configDir, 'projects') };
}

function home(): string {
  counter += 1;
  const dir = join(scratch, `home-${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function history(sid: string, at: string, ...ids: string[]): void {
  let previous: string | undefined;
  ids.forEach((id, index) => {
    recordBinding(sid, previous, id, index + 1, { home: at });
    previous = id;
  });
}

describe('binding history', () => {
  it('keeps accepted bindings oldest first, a rebind moving to the end', () => {
    const at = home();
    history('s_a', at, 'one', 'two', 'one');
    expect(bindingHistory('s_a', { home: at }).map((e) => e.id)).toEqual(['two', 'one']);
  });

  it('records a binding made before the history existed', () => {
    const at = home();
    recordBinding('s_a', 'pre-upgrade', 'next', 1, { home: at });
    expect(bindingHistory('s_a', { home: at }).map((e) => e.id)).toEqual(['pre-upgrade', 'next']);
  });

  it('stays bounded', () => {
    const at = home();
    history('s_a', at, ...Array.from({ length: BINDINGS_LIMIT + 5 }, (_, i) => `id-${i}`));
    const ids = bindingHistory('s_a', { home: at }).map((e) => e.id);
    expect(ids).toHaveLength(BINDINGS_LIMIT);
    expect(ids.at(-1)).toBe(`id-${BINDINGS_LIMIT + 4}`);
  });

  it('reads a corrupt file as no history', () => {
    const at = home();
    const dir = homePaths(at).sessionDir('s_a');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, BINDINGS_FILE), '{"bindings": [{"id": "../x", "at": 1}, {"id": "ok", "at": 2}');
    expect(bindingHistory('s_a', { home: at })).toEqual([]);
    writeFileSync(join(dir, BINDINGS_FILE), '{"bindings": [{"id": "../x", "at": 1}, {"id": "ok", "at": 2}]}');
    expect(bindingHistory('s_a', { home: at }).map((e) => e.id)).toEqual(['ok']);
  });

  it('never records an id that could not be a conversation', () => {
    const at = home();
    recordBinding('s_a', undefined, '../../etc', 1, { home: at });
    expect(bindingHistory('s_a', { home: at })).toEqual([]);
  });
});

describe('resume target', () => {
  it('falls back to the most recent earlier binding that has a transcript', () => {
    const at = home();
    const { projectsDir } = claudeConfig('old', 'real');
    history('s_a', at, 'old', 'real', 'nested-1', 'ghost');
    expect(resumeTarget('s_a', 'ghost', { home: at, projectsDir })).toEqual({
      id: 'real',
      replaced: 'ghost',
    });
  });

  it('keeps the bound id when it has a transcript', () => {
    const at = home();
    const { projectsDir } = claudeConfig('real', 'bound');
    history('s_a', at, 'real', 'bound');
    expect(resumeTarget('s_a', 'bound', { home: at, projectsDir })).toEqual({ id: 'bound' });
  });

  it('keeps the bound id when nothing earlier resolves either', () => {
    const at = home();
    const { projectsDir } = claudeConfig();
    history('s_a', at, 'lost', 'ghost');
    expect(resumeTarget('s_a', 'ghost', { home: at, projectsDir })).toEqual({ id: 'ghost' });
  });

  it('gives up when the projects tree cannot be read', () => {
    const at = home();
    history('s_a', at, 'real', 'ghost');
    const projectsDir = join(scratch, 'does-not-exist');
    expect(resumeTarget('s_a', 'ghost', { home: at, projectsDir })).toEqual({ id: 'ghost' });
  });

  it('has nothing to say about a tab that was never bound', () => {
    expect(resumeTarget('s_a', undefined, { home: home() })).toEqual({ id: undefined });
  });

  it('starts fresh when a tab that never took a turn has no transcript', () => {
    const { projectsDir } = claudeConfig();
    expect(resumeTarget('s_a', 'untouched', { home: home(), projectsDir }, false)).toEqual({
      id: undefined,
      replaced: 'untouched',
    });
  });

  it('resumes a tab that never took a turn when its conversation has a transcript', () => {
    const { projectsDir } = claudeConfig('imported');
    expect(resumeTarget('s_a', 'imported', { home: home(), projectsDir }, false)).toEqual({
      id: 'imported',
    });
  });

  it('keeps the bound id of a tab that never took a turn when the tree cannot be read', () => {
    const projectsDir = join(scratch, 'does-not-exist');
    expect(resumeTarget('s_a', 'untouched', { home: home(), projectsDir }, false)).toEqual({
      id: 'untouched',
    });
  });
});

/**
 * The field case end to end: a tab whose last binding has no transcript comes back on the
 * conversation it was really holding, through both paths that spawn `--resume`.
 */
describe('resuming a tab whose binding has no transcript', () => {
  const previousConfig = process.env['CLAUDE_CONFIG_DIR'];
  let h: Harness;
  let ctx: DaemonContext;

  beforeEach(async () => {
    process.env['CLAUDE_CONFIG_DIR'] = claudeConfig('real').configDir;
    h = await startBus();
    ctx = { log, bus: h.bus, pty: h.pty, registry: h.registry, version: TEST_VERSION };
  });

  afterEach(async () => {
    await h.close();
    if (previousConfig === undefined) delete process.env['CLAUDE_CONFIG_DIR'];
    else process.env['CLAUDE_CONFIG_DIR'] = previousConfig;
  });

  function poisonedTab(at: string, state: 'dead' | 'parked'): string {
    const sid = h.registry.create({ cwd: '/tmp/repo', name: 'repo' }).sid;
    history(sid, at, 'real', 'ghost');
    h.registry.patch(sid, { claudeSessionId: 'ghost', state });
    // Parking disposes the PTY; that is what lets an attach resume lazily.
    if (state === 'parked') h.pty.dispose(sid);
    return sid;
  }

  it('on session.resume', async () => {
    const manager = new SessionStateManager(ctx);
    manager.attach(createHookIngest(ctx));
    const sid = poisonedTab(augdeckHome(), 'dead');

    const viewer = await connect(h.port);
    viewer.send('session.resume', { sid });
    await viewer.waitFor((m) => m.t === 'session.upsert' && m.data.session.claudeSessionId === 'real');
    expect(h.pty.spawned.at(-1)).toMatchObject({ sid, resume: 'real' });
    await viewer.close();
    manager.close();
  });

  it('on the lazy resume of an attach', async () => {
    const at = home();
    const persistence = new Persistence(ctx, at, { handleSignals: false });
    persistence.start();
    const sid = poisonedTab(at, 'parked');

    const viewer = await connect(h.port);
    viewer.send('attach', { sid, cols: 80, rows: 24 });
    await viewer.waitForType('pty.snapshot');
    expect(h.pty.spawned.at(-1)).toMatchObject({ sid, resume: 'real' });
    expect(h.registry.get(sid)?.claudeSessionId).toBe('real');
    // Write-through: the corrected binding is what a restart would resume.
    expect(persistence.repos.sessions.list().find((s) => s.sid === sid)?.claudeSessionId).toBe('real');
    expect(readFileSync(join(homePaths(at).sessionDir(sid), BINDINGS_FILE), 'utf8')).toContain('real');
    await viewer.close();
    persistence.close();
  });
});

/** C4 3.0.1: Claude Code writes no transcript before the first turn, so `--resume` would fail. */
describe('resuming a tab that never took a turn', () => {
  const previousConfig = process.env['CLAUDE_CONFIG_DIR'];
  let h: Harness;
  let ctx: DaemonContext;

  beforeEach(async () => {
    process.env['CLAUDE_CONFIG_DIR'] = claudeConfig().configDir;
    h = await startBus();
    ctx = { log, bus: h.bus, pty: h.pty, registry: h.registry, version: TEST_VERSION };
  });

  afterEach(async () => {
    await h.close();
    if (previousConfig === undefined) delete process.env['CLAUDE_CONFIG_DIR'];
    else process.env['CLAUDE_CONFIG_DIR'] = previousConfig;
  });

  function untouchedTab(state: 'dead' | 'parked'): string {
    const sid = h.registry.create({ cwd: '/tmp/repo', name: 'repo' }).sid;
    h.registry.patch(sid, { claudeSessionId: 'untouched', state });
    if (state === 'parked') h.pty.dispose(sid);
    return sid;
  }

  it('on session.resume starts a new conversation in its folder', async () => {
    const manager = new SessionStateManager(ctx);
    manager.attach(createHookIngest(ctx));
    const sid = untouchedTab('dead');

    const viewer = await connect(h.port);
    viewer.send('session.resume', { sid });
    await viewer.waitFor((m) => m.t === 'session.upsert' && m.data.session.state === 'starting');
    expect(h.pty.spawned.at(-1)).toMatchObject({ sid, cwd: '/tmp/repo' });
    expect(h.pty.spawned.at(-1)?.resume).toBeUndefined();
    await viewer.close();
    manager.close();
  });

  it('on the lazy resume of an attach after a restart', async () => {
    const persistence = new Persistence(ctx, home(), { handleSignals: false });
    persistence.start();
    const sid = untouchedTab('parked');

    const viewer = await connect(h.port);
    viewer.send('attach', { sid, cols: 80, rows: 24 });
    await viewer.waitForType('pty.snapshot');
    expect(h.pty.spawned.at(-1)).toMatchObject({ sid, cwd: '/tmp/repo' });
    expect(h.pty.spawned.at(-1)?.resume).toBeUndefined();
    await viewer.close();
    persistence.close();
  });

  it('still resumes a tab that took a turn', async () => {
    const manager = new SessionStateManager(ctx);
    manager.attach(createHookIngest(ctx));
    const sid = untouchedTab('dead');
    const session = h.registry.get(sid)!;
    h.registry.patch(sid, { lastActiveAt: session.createdAt + 1 });

    const viewer = await connect(h.port);
    viewer.send('session.resume', { sid });
    await viewer.waitFor((m) => m.t === 'session.upsert' && m.data.session.state === 'starting');
    expect(h.pty.spawned.at(-1)).toMatchObject({ sid, resume: 'untouched' });
    await viewer.close();
    manager.close();
  });
});
