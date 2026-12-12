import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ClientMessageType,
  ServerData,
  ServerMessageType,
  Session,
} from '@augdeck/shared';
import { createHookIngest, type HookIngest } from '../src/hooks/index.js';
import { log } from '../src/log.js';
import { Persistence } from '../src/persist/index.js';
import { bindRegistryPty, createSessionRegistry, SessionStateManager } from '../src/state/index.js';
import type {
  BusClient,
  BusLike,
  ClientMessageHandler,
  DaemonContext,
  SessionRegistryLike,
} from '../src/seams.js';
import { FakePty } from './fakes.js';
import { connect, startBus, TEST_VERSION } from './harness.js';

/** BusLike double that records the broadcast and replays client messages into the handlers. */
class RecordingBus implements BusLike {
  readonly published: Array<{ t: ServerMessageType; data: unknown }> = [];
  private readonly handlers = new Map<ClientMessageType, ClientMessageHandler[]>();

  publish<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
    this.published.push({ t, data });
  }

  sendTo(): void {}

  handle(t: ClientMessageType, fn: ClientMessageHandler): void {
    const existing = this.handlers.get(t);
    if (existing) existing.push(fn);
    else this.handlers.set(t, [fn]);
  }

  snapshotProvider(): void {}
  broadcastPty(): void {}
  clientCount(): number {
    return 0;
  }
  async close(): Promise<void> {}

  dispatch(t: ClientMessageType, data: unknown): void {
    for (const fn of this.handlers.get(t) ?? []) void fn(data, {} as BusClient);
  }

  upserts(): Session[] {
    return this.published
      .filter((entry) => entry.t === 'session.upsert')
      .map((entry) => (entry.data as ServerData['session.upsert']).session);
  }
}

interface Harness {
  bus: RecordingBus;
  pty: FakePty;
  registry: SessionRegistryLike;
  ingest: HookIngest;
  manager: SessionStateManager;
  session: Session;
  post: (event: string, body?: Record<string, unknown>) => void;
  state: () => Session;
}

/** Mirrors the wiring `server.ts` does around `attachHookIngest`. */
function harness(): Harness {
  const bus = new RecordingBus();
  const pty = new FakePty();
  const registry = createSessionRegistry();
  bindRegistryPty(registry, pty);
  registry.onUpsert((session) => bus.publish('session.upsert', { session }));
  registry.onRemoved((sid) => bus.publish('session.removed', { sid }));

  const ctx: DaemonContext = { log, bus, pty, registry, version: 'test' };
  const ingest = createHookIngest(ctx);
  const manager = new SessionStateManager(ctx);
  manager.attach(ingest);

  const session = registry.create({ cwd: tmpdir(), name: 'demo' });
  return {
    bus,
    pty,
    registry,
    ingest,
    manager,
    session,
    post: (event, body = {}) =>
      ingest.enqueue({
        event,
        sid: session.sid,
        raw: JSON.stringify(body),
        receivedAt: Date.now(),
      }),
    state: () => registry.get(session.sid) as Session,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('hook stream', () => {
  it('broadcasts every transition once', async () => {
    const h = harness();
    expect(h.bus.upserts()).toHaveLength(1);

    h.post('UserPromptSubmit', { prompt: 'ship it' });
    await h.ingest.drained();
    expect(h.state().state).toBe('working');

    h.post('PermissionRequest', { tool_name: 'Bash' });
    await h.ingest.drained();
    expect(h.state().state).toBe('needs_you');
    expect(h.state().needsYou).toEqual(['permission']);

    h.post('PostToolUse', { tool_name: 'Bash' });
    await h.ingest.drained();
    expect(h.state().state).toBe('working');

    h.post('Stop');
    await h.ingest.drained();
    expect(h.state().state).toBe('idle');
    expect(h.bus.upserts().map((s) => s.state)).toEqual([
      'starting',
      'working',
      'needs_you',
      'working',
      'idle',
    ]);
  });

  it('reads the focused tab from the registry when the turn ends', async () => {
    const h = harness();
    h.registry.setFocus(null);
    h.post('UserPromptSubmit');
    h.post('Stop');
    await h.ingest.drained();
    expect(h.state().flags.unread).toBe(true);

    h.registry.setFocus(h.session.sid);
    expect(h.state().flags.unread).toBe(false);
    h.post('UserPromptSubmit');
    h.post('Stop');
    await h.ingest.drained();
    expect(h.state().flags.unread).toBe(false);
  });

  it('notifies the F12 hook point on every change', async () => {
    const h = harness();
    const changed: Session[] = [];
    h.manager.onSessionChanged((session) => changed.push(session));
    h.post('UserPromptSubmit');
    await h.ingest.drained();
    expect(changed.map((s) => s.state)).toEqual(['working']);
  });
});

describe('tool in flight (watchdog)', () => {
  it('stamps toolStartedAt on PreToolUse and drops it when the tool returns', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = harness();
    h.post('PreToolUse', { tool_name: 'Bash' });
    await h.ingest.drained();
    expect(h.state().activity?.toolStartedAt).toBeGreaterThan(0);

    h.post('PostToolUse', { tool_name: 'Bash' });
    await h.ingest.drained();
    vi.advanceTimersByTime(1000);
    expect(h.state().activity?.toolStartedAt).toBeUndefined();
    expect(h.state().activity?.lastTool).toBe('Bash');
    h.manager.close();
  });

  it('drops it on a failure too, so a crashed tool never reads as stuck', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = harness();
    h.post('PreToolUse', { tool_name: 'Bash' });
    await h.ingest.drained();
    h.post('PostToolUseFailure', { tool_name: 'Bash' });
    await h.ingest.drained();
    vi.advanceTimersByTime(1000);
    expect(h.state().activity?.toolStartedAt).toBeUndefined();
    h.manager.close();
  });
});

describe('upsert budget', () => {
  it('coalesces activity updates into one upsert per second', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = harness();
    const before = h.bus.upserts().length;

    for (const tool of ['Bash', 'Read', 'Edit', 'Grep', 'Glob']) {
      h.post('PreToolUse', { tool_name: tool });
    }
    await h.ingest.drained();
    expect(h.bus.upserts().length - before).toBe(1);
    expect(h.state().activity?.lastTool).toBe('Bash');

    vi.advanceTimersByTime(1000);
    expect(h.bus.upserts().length - before).toBe(2);
    expect(h.state().activity?.lastTool).toBe('Glob');

    h.manager.close();
  });

  it('lets a transition through while activity is throttled', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = harness();
    h.post('PreToolUse', { tool_name: 'Bash' });
    h.post('PreToolUse', { tool_name: 'Read' });
    h.post('PermissionRequest', { tool_name: 'Read' });
    await h.ingest.drained();

    const last = h.bus.upserts().at(-1) as Session;
    expect(last.state).toBe('needs_you');
    expect(last.activity?.lastTool).toBe('Read');
    h.manager.close();
  });

  it('never broadcasts for typing or pty output', async () => {
    const bus = await startBus();
    const ctx: DaemonContext = {
      log,
      bus: bus.bus,
      pty: bus.pty,
      registry: bus.registry,
      version: TEST_VERSION,
    };
    const ingest = createHookIngest(ctx);
    const manager = new SessionStateManager(ctx);
    manager.attach(ingest);
    const session = bus.registry.create({ cwd: tmpdir() });

    const inbox = await connect(bus.port);
    inbox.send('hello.client', {});
    await inbox.waitForType('hello');

    const dataB64 = Buffer.from('ls -la\r').toString('base64');
    for (let i = 0; i < 20; i += 1) inbox.send('pty.input', { sid: session.sid, dataB64 });
    for (let i = 0; i < 20; i += 1) bus.pty.emit(session.sid, new Uint8Array([0x61, 0x0a]));
    await inbox.settle(120);
    expect(inbox.messages.filter((m) => m.t === 'session.upsert')).toHaveLength(0);

    ingest.enqueue({
      event: 'UserPromptSubmit',
      sid: session.sid,
      raw: '{}',
      receivedAt: Date.now(),
    });
    const upsert = await inbox.waitForType('session.upsert');
    expect((upsert.data as ServerData['session.upsert']).session.state).toBe('working');

    manager.close();
    await inbox.close();
    await bus.close();
  });
});

describe('C1 actions', () => {
  it('parks the session and keeps the deliberate exit from reading as death', () => {
    const h = harness();
    h.bus.dispatch('session.park', { sid: h.session.sid });
    expect(h.state().state).toBe('parked');
    expect(h.state().parkedAt).toBeGreaterThan(0);
    expect(h.pty.killed).toContain(h.session.sid);

    h.pty.exit(h.session.sid, 0);
    expect(h.state().state).toBe('parked');
  });

  it('resumes with the claude session id when there is one', () => {
    const h = harness();
    h.registry.patch(h.session.sid, {
      claudeSessionId: 'claude-1',
      lastActiveAt: h.session.createdAt + 1,
    });
    h.bus.dispatch('session.park', { sid: h.session.sid });
    h.bus.dispatch('session.resume', { sid: h.session.sid });

    expect(h.state().state).toBe('starting');
    expect(h.state().parkedAt).toBeUndefined();
    expect(h.pty.spawned.at(-1)).toMatchObject({ sid: h.session.sid, resume: 'claude-1' });
  });

  it('resumes without one as a fresh conversation', () => {
    const h = harness();
    h.bus.dispatch('session.park', { sid: h.session.sid });
    h.bus.dispatch('session.resume', { sid: h.session.sid });
    expect(h.pty.spawned.at(-1)?.resume).toBeUndefined();
  });

  it('kills the process and the session', () => {
    const h = harness();
    h.bus.dispatch('session.kill', { sid: h.session.sid });
    expect(h.state().state).toBe('dead');
    expect(h.pty.killed).toContain(h.session.sid);
  });

  it('turns an unexpected pty exit into dead', () => {
    const h = harness();
    h.pty.exit(h.session.sid, 1);
    expect(h.state().state).toBe('dead');
  });

  it('discards an invalid or unknown action payload', () => {
    const h = harness();
    h.bus.dispatch('session.park', {});
    h.bus.dispatch('session.kill', { sid: 'not_a_session' });
    expect(h.state().state).toBe('starting');
  });
});

/** C1 3.2.1: a resume whose folder is gone answers `cwd_missing` and changes nothing. */
describe('resuming a session whose folder is gone', () => {
  it('answers cwd_missing on session.resume, with no spawn and no state change', async () => {
    const h = await startBus();
    const ctx: DaemonContext = { log, bus: h.bus, pty: h.pty, registry: h.registry, version: TEST_VERSION };
    const manager = new SessionStateManager(ctx);
    manager.attach(createHookIngest(ctx));
    const folder = mkdtempSync(join(tmpdir(), 'augdeck-gone-'));
    const sid = h.registry.create({ cwd: folder, name: 'gone' }).sid;
    const viewer = await connect(h.port);
    viewer.send('session.park', { sid });
    await viewer.waitFor((m) => m.t === 'session.upsert' && m.data.session.state === 'parked');
    rmSync(folder, { recursive: true, force: true });
    const before = h.registry.get(sid);
    const spawned = h.pty.spawned.length;

    viewer.send('session.resume', { sid });
    const error = await viewer.waitForType('error');
    expect(error.t === 'error' && error.data.code).toBe('cwd_missing');
    expect(h.registry.get(sid)).toBe(before);
    expect(h.pty.spawned).toHaveLength(spawned);
    await viewer.close();
    manager.close();
    await h.close();
  });

  it('does not resume it lazily on attach either', async () => {
    const h = await startBus();
    const ctx: DaemonContext = { log, bus: h.bus, pty: h.pty, registry: h.registry, version: TEST_VERSION };
    const home = mkdtempSync(join(tmpdir(), 'augdeck-gone-home-'));
    const persistence = new Persistence(ctx, home, { handleSignals: false });
    persistence.start();
    const folder = mkdtempSync(join(tmpdir(), 'augdeck-gone-'));
    const sid = h.registry.create({ cwd: folder, name: 'gone' }).sid;
    h.registry.patch(sid, { state: 'parked', claudeSessionId: 'c-1' });
    h.pty.dispose(sid);
    rmSync(folder, { recursive: true, force: true });
    const before = h.registry.get(sid);
    const spawned = h.pty.spawned.length;

    const viewer = await connect(h.port);
    viewer.send('attach', { sid, cols: 80, rows: 24 });
    await viewer.waitForType('pty.snapshot');
    expect(h.registry.get(sid)).toBe(before);
    expect(h.pty.spawned).toHaveLength(spawned);
    await viewer.close();
    persistence.close();
    await h.close();
    rmSync(home, { recursive: true, force: true });
  });
});
